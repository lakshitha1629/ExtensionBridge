# Security policy

Report suspected vulnerabilities using GitHub's private vulnerability reporting feature, under **Security → Report a vulnerability** on the public project repository. Include the affected revision, impact, and safe reproduction details. Send sensitive evidence through the private report.

## Security model

- Use the dashboard on the loopback address as a single-user local application. Browser-origin and Host checks help prevent cross-site requests and DNS rebinding. Local processes with access to the server or host are in the workstation trust boundary.
- OAuth uses PKCE and one-time state bound to the browser. Access and refresh tokens stay in process memory. Keep your local .env file in a private profile with restricted filesystem permissions.
- Review configuration branches and package scope. A repository's build scripts can run with the build runner's privileges. Configure protected workflow branches and GitHub environments before supplying publishing credentials.
- Package validation rejects traversal paths, symlinks, duplicate paths, suspect credential filenames, and private-key markers. Review the inventory for application-specific secrets and verify that build-time dependencies are trusted.
- The production action has write access to the supplied Chrome Web Store publisher scope. Prefer narrowly restricted service account federation, and revoke or rotate credentials if you suspect exposure.
