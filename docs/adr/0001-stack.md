# Decision 1 · Domain transactions and deployment

**Accepted for the simulator.** Keep the C++20 Drogon service responsible for identity, transport, MFA, sessions and transaction boundaries. Put financial invariants and state transitions alongside PostgreSQL row locks. Both HTTP and the worker share the same posting function. One SQL transaction coordinates approval, ledger, receipts and audit records. Redis does not determine a balance.

Use React, TypeScript and React Router in four Vite workspaces. Shared components cover controls, navigation primitives, disclosures and money formatting. Each entry point owns its route list and layouts.

CMake and vcpkg define the container build. The first Windows build predated Docker Desktop and WSL installation. The optional local build uses a workspace-only UCRT64 GCC 16 compiler, upstream prebuilt libraries and the same C++ sources. Local dependencies are excluded from version control. The [hosted Ubuntu run](https://github.com/gsingh21-be24/STRATA-BANK-/actions/runs/50795228589) separately verified the Linux build and deployment. The Linux image includes Autoconf Archive to support the pinned libsodium port.
