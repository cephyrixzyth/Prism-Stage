FROM python:3.13-slim-bookworm
LABEL org.opencontainers.image.title="Prism Stage" \
      org.opencontainers.image.description="Browser studio for visual shows, cues, and projection" \
      org.opencontainers.image.source="https://github.com/cephyrixzyth/Prism-Stage" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /opt/prism-stage
COPY --chown=0:0 . .
USER 10001:10001
EXPOSE 4863/tcp
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s \
  CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:4863/', timeout=3).close()"]
CMD ["python", "-B", "-u", "launch.py", "--web-only", "--host", "0.0.0.0", "--no-browser"]
