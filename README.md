# setup-tuki

Install [Tuki](https://github.com/tukijs/tuki), a JavaScript and TypeScript runtime, in GitHub Actions.

> The action is under development. A published Tuki release is required. The `v1` action tag is not available until the first action release; use `@main` for development testing once a runtime release exists.

## Usage

```yaml
steps:
  - uses: actions/checkout@v7
  - uses: tukijs/setup-tuki@v1
    with:
      tuki-version: latest
  - run: tuki --version
  - run: tuki main.ts
```

Pin a version or select a compatible stable release:

```yaml
- uses: tukijs/setup-tuki@v1
  with:
    tuki-version: '0.1.0'
```

| Input | Default | Description |
| --- | --- | --- |
| `tuki-version` | `latest` | Highest published stable version matching the selector. Supports exact versions (with or without `v`), partial versions, wildcards, caret and tilde ranges, comparison operators, hyphen ranges, and OR alternatives. Drafts and prereleases are excluded. |
| `token` | `github.token` | Token for GitHub release API requests. Public releases work with the default token; private upstream releases require a token with read access to `tukijs/tuki`. |

| Output | Description |
| --- | --- |
| `tuki-version` | Resolved version without the `v` prefix. |
| `tuki-path` | Absolute path to the executable. |

## Supported platforms

| OS | Architecture |
| --- | --- |
| Linux (glibc) | x64, arm64 |
| macOS | x64, arm64 |
| Windows | x64 |

The action resolves versions through GitHub Releases, downloads the matching archive from the official Tuki repository, checks it against `SHA256SUMS`, verifies the executable's reported version, and adds its directory to PATH. Verified installations are reused from the runner tool cache when available. GitHub-hosted runners do not persist the tool cache between separate jobs.

The action uses Node.js 24 and the runner's `tar` utility (including ZIP-capable bsdtar on Windows). No dependency installation is required.

## Development

```sh
npm run check
npm test
```

CI runs fixture tests on all five release targets. Dispatch **Release integration** after a Tuki release is published to test actual downloads, execution, and cache reuse.

## License

MIT.
