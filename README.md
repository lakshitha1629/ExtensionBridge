# ExtensionBridge

Connect. Build. Publish. Automatically.

ExtensionBridge connects your public or private GitHub repositories to existing Chrome Web Store extensions and themes. Use the local dashboard to configure a workflow, then let GitHub Actions build, package, and publish using credentials you control.

## Run locally

Install Node.js 24 LTS or newer. Clone this repository, then run these commands from the checkout.

~~~sh
npm ci
npm run build
npm start
~~~

Open [ExtensionBridge](http://127.0.0.1:4317). You can preview a workflow right away.

## Connect and run a dry run

1. Copy .env.example to .env. [Register and install a GitHub App](docs/setup.md#github-app), then enter its client ID, client secret, and slug in .env. Restart ExtensionBridge.
2. Under **Connections**, select **Connect GitHub**. Under **Pipelines**, load installations and choose your repository and branch.
3. Select **Detect projects**, check the package directory and build settings, then preview the dry-run workflow.
4. Create a draft configuration pull request. If the repository has no existing workflows, you can use **Run on isolated branch** instead. Check the result in **Deployments** and download the ZIP, inventory, and checksum from GitHub Actions.

## Check store status and publish

After the dry run, connect Google to verify an item in **Extensions & themes**. You can import the publisher and item IDs from the Developer Dashboard URL. Follow the [publishing guide](docs/publishing.md) to set up a protected GitHub environment and use the pinned [publisher action](action.yml).

Chrome Web Store requires the initial listing to be created in its Developer Dashboard. The publisher validates packages up to 128 MiB. Live production publishing and Marketplace distribution are pending validation.

## Development

~~~sh
npm test
npx playwright install chromium
npm run test:e2e
~~~

Run npm run build before browser tests. Set PLAYWRIGHT_CHROME=1 to use an installed Chrome. Tests use synthetic projects and mock publication responses.

Read [Architecture](docs/architecture.md), [Contributing](CONTRIBUTING.md), [Security](SECURITY.md), and the [release guide](docs/releasing.md).
