# Prism Stage

Prism Stage is a browser studio for audio-reactive visuals, live cues, and projection mapping. The image supports Linux AMD64 and ARM64.

![Prism Stage Workshop](https://raw.githubusercontent.com/cephyrixzyth/Prism-Stage/main/docs/workshop-container.webp)

## Quick start

```sh
docker run -d --name prism-stage --restart unless-stopped -p 4863:4863 cephyrixzyth/prism-stage:0.1.1
```

Open `http://SERVER:4863/` from your workstation. In Unraid, use bridge networking and map host TCP port 4863 to container TCP port 4863. Export shows with their media for backups. Browser storage is scoped to the address, port, and protocol you use to open the studio.

Use trusted HTTPS or workstation localhost for browser features such as camera, microphone, Web MIDI, and WebRTC. Run the workstation launcher for hardware bridge features such as OSC, Art-Net, sACN, PJ-Link, and native video sharing.

[Docker and Unraid guide](https://github.com/cephyrixzyth/Prism-Stage/blob/main/docs/docker-unraid.md) · [Portable workstation download](https://github.com/cephyrixzyth/Prism-Stage/releases/latest) · [MIT license](https://github.com/cephyrixzyth/Prism-Stage/blob/main/LICENSE) · [Report an issue](https://github.com/cephyrixzyth/Prism-Stage/issues)
