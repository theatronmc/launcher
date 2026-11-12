# Theatron Launcher

Theatron Launcher is a desktop application for creating and managing local Minecraft servers, then connecting them to a Theatron panel. It uses Electron and runs alongside the local Paper server.

> **Availability:** This repository currently contains a README only. Source code and installers are not available here yet.

## What the launcher does

- Download compatible Java, Paper, and Theatron plugin artifacts.
- Create and supervise local servers, with console and local file access.
- Select Apeyron Cloud or a self-hosted Theatron instance at runtime, sign in through the system browser, and link each local server to its owning instance.
- Keep credentials and server bindings separate between instances.

The launcher talks to a selected [Theatron engine and panel](https://github.com/theatronmc/theatron) for sign-in, server enrollment, and visual authoring. Its local server files and processes stay on the user's computer. Online Sharing, when available for the selected instance, uses the optional [Theatron Relay](https://github.com/theatronmc/relay).

For the product, visit [theatronmc.com](https://theatronmc.com).
