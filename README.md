# Theatron Launcher

Theatron Launcher is the desktop companion for creating and managing local Minecraft/Paper servers and connecting them to a chosen Theatron instance.

> **Status — preparing the open-source release.** The launcher source, installers, and license are not published here yet. This repository is not currently buildable or installable.

## Intended responsibilities

- Download verified Java, Paper, and compatible Theatron plugin artifacts.
- Create and supervise local servers, with console and local file access.
- Select Apeyron Cloud or a self-hosted Theatron instance at runtime, sign in through the system browser, and link each local server to its owning instance.
- Keep credentials and server bindings separate between instances.

The engine and visual authoring panel belong to [Theatron core](https://github.com/theatronmc/theatron). The launcher is a desktop client, not a second engine. A launcher-managed local Theatron panel is being considered as a later local-lab mode; it is not part of the initial launcher release.

## Release path

The source will be extracted with versioned public core protocols and a tested instance-profile migration. Desktop builds and platform support will be documented when qualified. Until then, there are no official downloads in this repository.

For the product, visit [theatronmc.com](https://theatronmc.com).
