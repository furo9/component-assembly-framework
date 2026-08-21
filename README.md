# Component Composition Framework

Component Composition Framework is a framework for building projects made of independent components.

It focuses on clear boundaries, explicit ports, connectors, and hosts, plus observable connections between parts of a system. The goal is to support inspection and AI-assisted workflows where context needs to stay limited and predictable.

## At a glance

- Components expose ports
- Connectors link ports together
- Hosts run components
- The manifest defines the overall structure
- Runtime behavior is meant to stay observable and controllable

## Why it exists

The project focuses on AI-assisted development by making component boundaries, ports, connectors, hosts, and relationships explicit instead of scattered across the codebase.

## Status

This repository contains the first SDK slice: typed ports, synchronous component handlers, named async requests, and an in-memory host that runs the component mailbox.

## Documentation

The markdown documentation lives in [`apps/ccf-docs/content/`](apps/ccf-docs/content/).

The example packages live in [`examples/`](examples/).

Run the minimal two-component app with:

```sh
pnpm example:simple-app
```
