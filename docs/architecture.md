# Architecture

The React UI and Fastify API share a loopback origin. Fastify checks the Host header, restricts mutations to dashboard requests, and adds a restrictive Content Security Policy. SQLite stores the registered item and pipeline metadata. OAuth state and provider tokens live in the server process and are discarded on exit.

GitHub sign-in uses a GitHub App user access token. The API checks installation repository access again before reading a repository or changing its configuration. Project detection reads manifest and package metadata from one Git commit. The configuration PR creates one commit on a feature ref and preserves existing workflow paths.

A generated workflow runs a repository's build on a GitHub-hosted runner. The packaging module creates a sorted ZIP with fixed timestamps, portable paths, a root manifest, a SHA-256, and a file inventory. Its portable entry point is copied into the configuration PR so dry runs work independently. Approval is based on the exact workflow and packaging script reviewed in GitHub.

A production workflow retrieves the ZIP in a separate job without checking out the build repository. It verifies the checksum and runs the publisher action at an immutable commit reference. Deployment credentials are referenced through environment secrets or short-lived GitHub identity federation. GitHub Actions can continue running after the dashboard closes.
