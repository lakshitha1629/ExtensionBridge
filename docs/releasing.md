# Release ExtensionBridge

1. Run the build, automated tests, production dependency audit, and workflow lint.
2. Review the staged tree for private test references, local configuration, database files, and credentials.
3. Publish the source from an authorized public GitHub repository. Enable private vulnerability reporting in the repository's security settings.
4. In **Settings → Pages**, choose **GitHub Actions** as the source. Run the **Documentation site** workflow from the approved release branch. It derives the public URLs for the site and sitemap from GitHub.
5. Publish a versioned GitHub release based on the changelog and record the full commit SHA for consumers. Reference the root action as OWNER/REPO@FULL_COMMIT_SHA.
6. For a Marketplace listing, use GitHub's release publishing screen and follow its metadata, agreement, and authentication requirements.

## Initial release notes

The initial version includes local GitHub App and Google authorization, repository and branch discovery, item status, draft workflow pull requests, deterministic ZIP packaging, workflow monitoring, and a reusable Chrome Web Store publisher. Live upload, production authentication, and theme publishing require controlled verification for the chosen publisher.

See [GitHub Marketplace release requirements](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace).
