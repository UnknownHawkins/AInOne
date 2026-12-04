# Gateway infrastructure

The official sources are intentionally isolated under `ai-gateways/*/source`. Each gateway uses its own upstream Docker Compose project, environment, volumes, and port. Never merge the projects before checking their services, networks, bind mounts, environment variables, and health checks.

Run the installer scripts after network access is available. They clone the complete upstream repositories and copy requested root-level convenience files without modifying the originals. The FreeLLMAPI installer deliberately does not pipe the remote installer into a shell; it clones a reviewable copy instead.

FreeLLMAPI must stay loopback/private and is only for single-user personal experimentation. It is disabled in AInOne by default.
