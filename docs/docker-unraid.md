# Prism Stage on Docker and Unraid

Run on a trusted LAN with `docker run -d --name prism-stage --restart unless-stopped -p 4863:4863 ghcr.io/cephyrixzyth/prism-stage:latest`. Open `http://SERVER:4863/` for the browser studio. In Unraid, use bridge networking and map host TCP port 4863 to container TCP port 4863. The same image runs as a non-root user with no special devices or volume mounts.

Docker Hub also publishes the same image as `cephyrixzyth/prism-stage:latest`, or pin a release such as `cephyrixzyth/prism-stage:0.1.1`. Release numbers are listed under the repository's tags.

The browser does the rendering and keeps shows, media, and settings in its own storage. Export shows with media for backup or transfer. Use one consistent browser address. A change of hostname, port, or protocol creates a separate storage origin.

For camera, microphone, Web MIDI, WebRTC receivers, and local clip storage, serve the app through a trusted HTTPS reverse proxy. You can also open it at localhost when Docker runs on your workstation. Use access control at the proxy before sharing it beyond a trusted network.

For OSC, the phone remote, Art-Net, sACN, PJ-Link, Ableton Link, Pro DJ Link, and native video sharing, run the workstation launcher as described in the [control bridge guide](control-bridge.md) and [integration guide](integrations.md). The container serves browser assets and has no hardware bridge.

## Release maintenance

The [Container release workflow](../.github/workflows/container-release.yml) runs the unit tests and starts a read-only, web-only container on the GitHub runner. Run it manually on the main branch for a smoke test without publishing. A stable tag such as `v0.2.0` publishes both architectures to GHCR, mirrors the version to Docker Hub, verifies its digest, then updates Docker Hub's `latest` tag.

The mirror job uses the `DOCKERHUB_TOKEN` Actions secret in the `DOCKERHUB` environment. Use a Docker Hub access token with read and write access for the publishing account.
