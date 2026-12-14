import { timingSafeEqual } from 'node:crypto';
import { DEFAULT_DAILY_CAP, MONTH_CHECK_FROM, monthEndPlan } from './month-end.mjs';
const TZ = 'Asia/Jerusalem';
const local = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const display = new Intl.DateTimeFormat('he-IL', {
  timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const help = [
  'סיבוס | פקודות', '/balance · יתרה עדכנית', '/status · מצב חיבור',
  '/low 50 · התראה מתחת ל־50 ₪', '/low off · כיבוי התראת יתרה',
  '/daily 12:00 · יתרה יומית, שעון ישראל', '/daily off · כיבוי התזכורת היומית',
  '/monthend on · מתי להתחיל לנצל יתרה לשוברים (100 ₪ ביום)',
  '/monthend 75 · תקרה אישית אחרת; /monthend off · כיבוי'
].join('\n');
export function localTime(ms) {
  const {year, month, day, hour, minute} = Object.fromEntries(
    local.formatToParts(ms).map(({type, value}) => [type, value])
  );
  return {date: [year, month, day].join('-'), time: hour + ':' + minute, hour: Number(hour)};
}
export const shekels = n => '₪' + (BigInt(n) / 100n) + '.' + String(BigInt(n) % 100n).padStart(2, '0');
export const amount = s => {
  if (!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(s)) return;
  const [whole, sub = ''] = s.replace(',', '.').split('.');
  const n = Number(whole) * 100 + Number(sub.padEnd(2, '0'));
  return n > 0 ? n : undefined;
};
const sender = m => {
  const from = m?.from;
  if (!from || from.is_bot || !Number.isSafeInteger(from.id) || from.id <= 0 ||
      m.chat?.type !== 'private' || m.chat.id !== from.id || m.forward_origin || m.sender_chat) return;
  return from.id;
};
const balanceText = b => 'יתרת סיבוס: ' + shekels(b.agorot) + ' · נבדקה ב־' + display.format(b.checked);
const monthEndText = (plan, cap) => [
  'סוף החודש מתקרב: כדאי להתחיל לקנות שוברים היום.',
  'בתקרה של ' + shekels(cap) + ' ביום נדרשים ' + plan.daysNeeded +
    ' ימי קנייה. נשארו ' + plan.daysLeft + ' ימים כולל היום.',
  plan.unspentAtCap ? 'גם בניצול התקרה בכל יום, כ־' + shekels(plan.unspentAtCap) +
    ' צפויים להישאר.' : '',
  'החישוב מניח שזו יתרה חודשית זמינה ושמלוא התקרה פנויה בכל יום. הרכישה נעשית ידנית בסיבוס.'
].filter(Boolean).join('\n');
const failure = e => ({
  'sign-in': 'החיבור לסיבוס לא פעיל. משלימים התחברות מקומית בצד של Cubit, לא בטלגרם.',
  token: 'Cubit לא קיבל את מפתח השירות. בדוק את ההגדרות המקומיות.',
  stale: 'הנתון האחרון ישן, ולכן לא אציג אותו כיתרה עדכנית.',
  'rate-limited': 'Cubit ביקש להאט. נסה שוב מאוחר יותר.'
})[e?.kind] ?? 'לא הצלחתי לקרוא את יתרת סיבוס כרגע.';

export class Bot {
  constructor(store, source, telegram, now = Date.now) {
    Object.assign(this, {store, source, telegram, now});
  }
  async update(u) {
    const m = u?.message, who = sender(m);
    if (!who || typeof m.text !== 'string') return;
    const text = m.text.trim(), cfg = this.store.get('config');
    if (!cfg) return;
    if (!cfg.owner) {
      const code = /^\/start ([a-f0-9]{24})$/.exec(text)?.[1];
      if (!code || !/^[a-f0-9]{24}$/.test(cfg.pairCode ?? '') || cfg.pairExpires <= this.now() ||
          !timingSafeEqual(Buffer.from(code), Buffer.from(cfg.pairCode))) return;
      const paired = this.store.tx(() => {
        const current = this.store.get('config');
        if (current.owner || current.pairCode !== code || current.pairExpires <= this.now()) return false;
        this.store.set('config', {...current, owner: who, pairCode: null, pairExpires: 0});
        return true;
      });
      if (paired) await this.telegram.send(who, 'הצ׳אט חובר.\n\n' + help);
      return;
    }
    if (who !== cfg.owner) return;
    if (text === '/start' || text === '/help') return this.telegram.send(who, help);
    if (text === '/balance' || text === '/status') {
      const at = this.now();
      if ((this.store.get('lastManual') ?? -Infinity) + 5000 > at) return;
      if ((this.store.get('sourceRetryAt') ?? 0) > at)
        return this.telegram.send(who, failure({kind: 'rate-limited'}));
      this.store.set('lastManual', at);
      let reply;
      try {
        if (text === '/balance') reply = balanceText(await this.source.balance());
        else reply = (await this.source.status()) === 'AUTHENTICATED' ?
          'Cubit מדווח שהחיבור לסיבוס פעיל.' : failure({kind: 'sign-in'});
      } catch (e) {
        if (e?.kind === 'rate-limited') this.honorRateLimit(e, at);
        reply = failure(e);
      }
      return this.telegram.send(who, reply);
    }
    const [command, arg, ...extra] = text.split(/\s+/);
    if (extra.length || !arg) return;
    if (command === '/low') {
      const limit = arg === 'off' ? null : amount(arg);
      if (limit === undefined) return this.telegram.send(who, 'דוגמה: /low 50 או /low off');
      this.store.tx(() => {
        const current = this.store.get('settings') ?? {};
        this.store.set('settings', {...current, limit});
        if (current.limit !== limit) this.store.set('alerts', {...this.store.get('alerts'), below: null});
      });
      return this.telegram.send(who, limit === null ? 'התראת היתרה כובתה.' :
        'תישלח התראה כשהיתרה תהיה מתחת ל־' + shekels(limit) + '.');
    }
    if (command === '/monthend') {
      const cap = arg === 'off' ? null : arg === 'on' ? DEFAULT_DAILY_CAP : amount(arg);
      if (cap === undefined) return this.telegram.send(who, 'דוגמה: /monthend on, /monthend 100 או /monthend off');
      this.store.tx(() => {
        const current = this.store.get('settings') ?? {};
        this.store.set('settings', {...current, monthCap: cap});
        if (current.monthCap !== cap) this.store.set('alerts', {...this.store.get('alerts'), monthCheckDate: null});
      });
      return this.telegram.send(who, cap === null ? 'התראת סוף החודש כובתה.' :
        'התראת סוף החודש פעילה לפי תקרה של ' + shekels(cap) +
        ' ביום. החישוב מתאים אם היתרה שמוצגת ב־Cubit היא יתרת החודש הזמינה לשוברים; אין רכישה אוטומטית.');
    }
    if (command === '/daily') {
      const daily = arg === 'off' ? null : arg;
      if (daily && !/^(?:0[6-9]|1\d|2[0-2]):[0-5]\d$/.test(daily)) {
        return this.telegram.send(who, 'בחר שעה בין 06:00 ל־22:59, למשל /daily 12:00.');
      }
      this.store.set('settings', {...this.store.get('settings'), daily});
      return this.telegram.send(who, daily === null ? 'התזכורת היומית כובתה.' :
        'תזכורת יומית נקבעה ל־' + daily + ' לפי שעון ישראל.');
    }
  }
  honorRateLimit(error, now) {
    const until = Number.isFinite(error.retryAt) && error.retryAt > now ? error.retryAt : now + 60000;
    this.store.set('sourceRetryAt', Math.max(this.store.get('sourceRetryAt') ?? 0, until));
  }
  async scheduled() {
    const now = this.now(), slot = localTime(now);
    const cfg = this.store.get('config');
    if (!cfg?.owner || slot.hour < 6 || slot.hour >= 23) return;
    const settings = this.store.get('settings') ?? {};
    const state = this.store.get('alerts') ?? {};
    const dailyDue = Boolean(settings.daily && slot.time >= settings.daily && state.dailyDate !== slot.date);
    const month = slot.date.slice(0, 7);
    const monthDue = Boolean(settings.monthCap && slot.time >= MONTH_CHECK_FROM &&
      state.monthNotified !== month && state.monthCheckDate !== slot.date);
    if (settings.limit == null && !dailyDue && !monthDue) return;
    const gap = dailyDue || monthDue ? 60000 : 15 * 60000;
    if ((this.store.get('sourceRetryAt') ?? 0) > now || (state.retryAt ?? 0) > now ||
        (state.checkDate === slot.date && (state.attemptAt ?? -Infinity) + gap > now)) return;
    this.store.set('alerts', {...state, attemptAt: now, checkDate: slot.date});
    let balance;
    try { balance = await this.source.balance(); }
    catch (e) {
      if (e?.kind === 'rate-limited') this.honorRateLimit(e, now);
      const failures = Math.min(4, (state.failures ?? 0) + 1);
      const waitMinutes = e?.kind === 'sign-in' || e?.kind === 'token' ? 15 : [2, 4, 8, 15][failures - 1];
      const notify = e?.kind === 'sign-in' && !state.signInNotified &&
        Boolean(settings.limit != null || settings.daily);
      this.store.set('alerts', {...this.store.get('alerts'), failures,
        retryAt: Math.max(now + waitMinutes * 60000, e?.retryAt ?? 0),
        signInNotified: Boolean(state.signInNotified || notify)});
      if (notify) await this.telegram.send(cfg.owner, failure(e));
      return;
    }
    const below = settings.limit == null ? null : balance.agorot < settings.limit;
    const lowDue = below === true && state.below !== true;
    const plan = monthDue && monthEndPlan(slot.date, balance.agorot, settings.monthCap);
    // Record delivery before the send. An ambiguous send must not repeat after a restart.
    this.store.set('alerts', {...this.store.get('alerts'), below, signInNotified: false, failures: 0, retryAt: 0,
      dailyDate: dailyDue ? slot.date : state.dailyDate ?? null,
      monthCheckDate: plan ? slot.date : state.monthCheckDate ?? null,
      monthNotified: plan?.due ? month : state.monthNotified ?? null});
    if (lowDue || dailyDue || plan?.due) {
      await this.telegram.send(cfg.owner, [
        lowDue ? 'יתרת סיבוס נמוכה מהסף שקבעת.' : '',
        balanceText(balance),
        plan?.due ? monthEndText(plan, settings.monthCap) : ''
      ].filter(Boolean).join('\n'));
    }
  }
}
