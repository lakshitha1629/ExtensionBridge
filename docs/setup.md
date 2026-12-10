# Connect your accounts

## GitHub App

1. In GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. For an organization-owned private app, use that organization's settings.
2. Enter a homepage URL and add **http://127.0.0.1:4317/oauth/github** as the user authorization callback. Update the callback if you changed PORT. Leave webhooks disabled and enable expiring user tokens.
3. Add the repository permissions in the table below. Create the app and generate a client secret.
4. Copy .env.example to .env. Enter GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_APP_SLUG. The slug is the last part of the app's public settings URL or install page.
5. Install the app using **Only select repositories**. An organization administrator may need to approve installation. The signed-in user also needs access to the selected repos.
6. Restart ExtensionBridge and choose **Connections → Connect GitHub**. Then choose **Pipelines → Load installations**.

| Repository permission | Access | Used for |
| --- | --- | --- |
| Contents | Read and write | Read project files and create a test or configuration branch |
| Workflows | Read and write | Add GitHub Actions workflows |
| Pull requests | Read and write | Open a draft configuration pull request |
| Actions | Read | Track workflow runs |

GitHub grants Metadata read automatically. Keep .env on your computer. ExtensionBridge uses the app's user authorization flow and needs no app private key.

Use a private GitHub App for your own self-hosted instance. People running their own copies can register their own apps. Sharing the MIT-licensed source gives them the same functionality without granting access to your account or installations. See [GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app) and [user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

## Google developer account

1. Enable Chrome Web Store API in a Google Cloud project you manage.
2. Configure a consent screen and create a web application OAuth client. Register **http://127.0.0.1:4317/oauth/google** as an authorized redirect URI.
3. In testing mode, add the Google accounts you will connect as test users. Testing-mode refresh tokens can expire after seven days for applications requesting scopes beyond basic identity.
4. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET locally and restart. Open **Connections → Connect Google**.
5. On the **Extensions & themes** page, import the dashboard URL or enter the IDs. Check status to verify access. The dashboard requests identity and Chrome Web Store read-only authorization.

See [Chrome Web Store authentication](https://developer.chrome.com/docs/webstore/using-api) and [Google OAuth token expiration](https://developers.google.com/identity/protocols/oauth2#expiration).
