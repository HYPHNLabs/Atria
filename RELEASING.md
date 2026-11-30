# Releasing Atria

Atria ships three things that must always carry the same version:

- the npm package `@hyphnlabs/atria` (`packages/cli`), which holds the CLI;
- the Claude Code plugin (`plugins/atria`), whose launcher runs exactly that npm version through `npx`;
- the Codex package (`plugins/atria-codex`), generated from the Claude Code plugin.

`packages/cli/package.json` is the single source of the version. `node scripts/version.mjs --check` fails if the plugin manifest, the Claude marketplace entry or the launcher pin differ from it. CI runs that check, and `node scripts/build-codex.mjs --check` runs it too.

Users install the plugins from `main`, and the launcher downloads the pinned version from npm. So **the npm package must be published before a version bump reaches `main`**; otherwise new installs fail with "not found on the npm registry".

## One-time setup for the npm organisation owner

1. Create (or sign in to) an npm account and turn on two-factor authentication for **authorisation and publishing** (security key or authenticator app).
2. Create the free npm organisation `hyphnlabs` at <https://www.npmjs.com/org/create>. Public scoped packages need no paid plan.
3. In the organisation settings, require two-factor authentication for all members, and add only the people who publish.
4. Sign in on the release machine with `npm login`, and check with `npm whoami`.

The first publish creates the package. After that, in the package settings on npmjs.com, set **Publishing access** to require two-factor authentication and disallow tokens. (Once publishing moves to GitHub Actions, the trusted publisher below still works with that setting.)

## Release steps

1. **Bump the version once**, on a release branch:

   ```bash
   node scripts/version.mjs 0.2.0
   ```

   This writes the version to `packages/cli/package.json`, the plugin manifest, the marketplace entry and the launcher pin, then regenerates `plugins/atria-codex`. Add a section to `CHANGELOG.md`.

2. **Build and check:**

   ```bash
   pnpm install --frozen-lockfile
   pnpm bundle
   pnpm test
   pnpm typecheck
   node scripts/build-codex.mjs --check
   claude plugin validate --strict plugins/atria
   ```

3. **Look at what will be published:**

   ```bash
   cd packages/cli && npm pack --dry-run
   ```

   Expect `dist/atria.mjs`, `dist/template/`, `LICENSE`, `NOTICE`, `README.md` and `package.json`, nothing else. To try the exact tarball through the plugin first:

   ```bash
   cd packages/cli && npm pack
   ```

   ```bash
   ATRIA_CLI="$PWD/packages/cli/hyphnlabs-atria-0.2.0.tgz" plugins/atria/bin/atria --version
   ```

4. **Publish to npm** from `packages/cli` (npm asks for the two-factor code; `prepack` rebuilds the bundle):

   ```bash
   cd packages/cli && npm publish
   ```

   Then check it from a clean folder: `npx -y @hyphnlabs/atria@0.2.0 --version`.

5. **Merge the release branch into `main`** (CI must be green), then tag the merge commit:

   ```bash
   git tag v0.2.0
   ```

   ```bash
   git push origin v0.2.0
   ```

6. **Build the Codex ZIP** for the OpenAI plugin directory and attach it to a GitHub release for the tag:

   ```bash
   pnpm pack:codex
   ```

   This writes `dist/atria-codex-0.2.0.zip`. Upload it where the directory asks for it. Claude Code users get the new version from the marketplace in this repository; resubmit to the Claude plugin directory if it needs a new review.

If a published version is broken, publish a fixed patch version and release it the same way. Avoid `npm unpublish`: plugins pinned to the old version would stop working. `npm deprecate @hyphnlabs/atria@<version> "<reason>"` warns without breaking installs.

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
