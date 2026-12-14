# Contributing

Use Node.js 24+ and run `npm test` before opening a pull request. Tests should
use fake credentials and a local mock Cubit service; no real Cibus account is
needed. Describe the change and its tests. Ordinary bugs can go in GitHub
Issues; security or privacy reports should follow [SECURITY.md](SECURITY.md).

Only submit material you have the right to contribute. Contributions
intentionally submitted for inclusion are provided under [Apache-2.0](LICENSE)
as described in section 5 of the license, unless stated otherwise. Keep
attribution and license notices for reused material. Do not submit provider
assets, private account data, credentials or proprietary code or interfaces
without authorization. Code for automated checkout, private provider API
calls, or evading login or access controls is outside this project's scope.

The repository contains a [GitHub Actions example](docs/github-actions.example.yml),
not an enabled workflow. Before publishing built images, review the base
image and runtime packages and preserve the notices applicable to what is
actually distributed.
