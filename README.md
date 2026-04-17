# Lost & Found

Lost & Found is a Node.js, Express, and MongoDB app behind nginx with fail-closed TLS and automatic self-signed certificate fallback in Docker.

Core UI assets are served locally. Bootstrap CSS and JS are exposed from `/vendor/bootstrap`, and the app no longer depends on public Bootstrap CDNs or Google Fonts for initial render.

## Index

- App home: `/`
- Setup guide: [docs/setup.md](docs/setup.md)
- Deployment guide: [docs/deployment.md](docs/deployment.md)
