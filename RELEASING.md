# Releasing Atria

Atria ships three things:

- the npm package `@hyphnlabs/atria` (`packages/cli`), which holds the CLI;
- the Claude Code plugin (`plugins/atria`), whose skills run an exact version of that package with `npx -y @hyphnlabs/atria@<version>`, written out in each SKILL.md;
- the packages for other platforms (`plugins/atria-codex` and the other `plugins/atria-*` folders), generated from the Claude Code plugin by `scripts/build-plugins.mjs`.

There are two versions, and they move independently:

- **CLI version:** `packages/cli/package.json`. Every pin in `plugins/atria/skills/**/*.md` must equal it.
- **Plugin version:** `plugins/atria/.claude-plugin/plugin.json`, its entry in `.claude-plugin/marketplace.json`, and the generated manifests of the other packages.

`node scripts/version.mjs --check` fails if the marketplace entry differs from the plugin manifest, or any skill pin differs from the CLI version. `node scripts/version.mjs --check-published` also fails if that CLI version is not on npm. CI runs both, and `node scripts/build-plugins.mjs --check` fails if any generated package differs.

A plugin-only change (skill wording, manifest, icon) needs no npm release: bump the plugin version and merge. A CLI change needs an npm release, then a new pin, then a plugin bump so users receive it.

Users install the plugins from `main`, and the skills download the pinned version from npm. So **the npm package must be published before a new pin reaches `main`**; otherwise new installs fail with "404 Not Found". The `--check-published` step in CI stops such a pull request.

## Plugin-only release

```bash
node scripts/version.mjs plugin 0.1.3
```

This sets the plugin manifest and marketplace entry and regenerates every `plugins/atria-*` package. Add a CHANGELOG entry, run the checks from step 2 below, merge, and tag `plugin-v0.1.3` if you want a marker. Resubmit to the plugin directories if they need a new review.

## One-time setup for the npm organisation owner

1. Create (or sign in to) an npm account and turn on two-factor authentication for **authorisation and publishing** (security key or authenticator app).
2. Create the free npm organisation `hyphnlabs` at <https://www.npmjs.com/org/create>. Public scoped packages need no paid plan.
3. In the organisation settings, require two-factor authentication for all members, and add only the people who publish.
4. Sign in on the release machine with `npm login`, and check with `npm whoami`.

The first publish creates the package. After that, in the package settings on npmjs.com, set **Publishing access** to require two-factor authentication and disallow tokens. (Once publishing moves to GitHub Actions, the trusted publisher below still works with that setting.)

## CLI release steps

1. **Bump the CLI version and the plugin version**, on a release branch:

   ```bash
   node scripts/version.mjs cli 0.2.0
   ```

   ```bash
   node scripts/version.mjs plugin 0.2.0
   ```

   The first writes the version to `packages/cli/package.json` and every skill's `npx` pin; the second sets the plugin manifest and marketplace entry. Both regenerate every `plugins/atria-*` package. Add a section to `CHANGELOG.md`. CI's `--check-published` step fails on this branch until step 4 is done; that is expected.

2. **Build and check:**

   ```bash
   pnpm install --frozen-lockfile
   pnpm bundle
   pnpm test
   pnpm typecheck
   node scripts/build-plugins.mjs --check
   node scripts/check-plugin.mjs
   claude plugin validate --strict plugins/atria
   ```

3. **Look at what will be published:**

   ```bash
   cd packages/cli && npm pack --dry-run
   ```

   Expect `dist/atria.mjs`, `dist/template/`, `LICENSE`, `NOTICE`, `README.md` and `package.json`, nothing else. To try the exact tarball through the skills first, run `npm pack` in `packages/cli` and install the `.tgz` into a test folder as described in CONTRIBUTING.md; the skills' `npx -y @hyphnlabs/atria@0.2.0` then runs it without the registry.

4. **Publish to npm** from `packages/cli` (npm asks for the two-factor code; `prepack` rebuilds the bundle):

   ```bash
   cd packages/cli && npm publish
   ```

   Then check it from a clean folder: `npx -y @hyphnlabs/atria@0.2.0 --version`, and `node scripts/version.mjs --check-published`.

5. **Merge the release branch into `main`** (CI must be green), then tag the merge commit:

   ```bash
   git tag v0.2.0
   ```

   ```bash
   git push origin v0.2.0
   ```

6. **Build the upload archives** for directories that take one, and attach them to a GitHub release for the tag:

   ```bash
   pnpm pack:plugins
   ```

   This writes `dist/atria-codex-0.2.0.zip` (and any other archives listed in [docs/platforms.md](docs/platforms.md)). Upload it where the directory asks for it. Claude Code users get the new version from the marketplace in this repository; resubmit to the Claude plugin directory if it needs a new review.

If a published version is broken, publish a fixed patch version and release it the same way. Avoid `npm unpublish`: installed plugins pinned to the old version would stop working. `npm deprecate @hyphnlabs/atria@<version> "<reason>"` warns without breaking installs.

## Later: publish from GitHub Actions with provenance

Once the repository is public, move publishing to GitHub Actions so every version on npm carries a provenance statement that links it to the commit and workflow that built it.

1. On npmjs.com, open the package settings for `@hyphnlabs/atria` and add a **trusted publisher**: GitHub Actions, organisation `HYPHNLabs`, repository `Atria`, workflow file `release.yml`. Trusted publishing uses short-lived OIDC credentials, so no npm token is stored in GitHub, and provenance is generated automatically.
2. Add `.github/workflows/release.yml` along these lines:

   ```yaml
   name: Release
   on:
     push:
       tags: ['v*']
   permissions:
     contents: read
     id-token: write # OIDC for npm trusted publishing and provenance
   jobs:
     publish:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: pnpm/action-setup@v4
         - uses: actions/setup-node@v4
           with:
             node-version: 22
             registry-url: https://registry.npmjs.org
         - run: npm install -g npm@latest # trusted publishing needs a recent npm
         - run: pnpm install --frozen-lockfile
         - run: node scripts/version.mjs --check
         - run: test "v$(node -p "require('./packages/cli/package.json').version")" = "$GITHUB_REF_NAME"
         - run: pnpm bundle && pnpm test
         - run: npm publish --provenance
           working-directory: packages/cli
   ```

3. Protect the `v*` tags (repository rules) so only maintainers can trigger a release, and consider a GitHub environment with required reviewers for the publish job.

With this in place, steps 4 and 5 above become: merge the release branch, then push the tag. The workflow publishes, and the npm page shows the provenance badge. Publish to npm before the version bump lands on `main` still holds, so push the tag from the release branch's last commit, wait for the publish, then merge.
