# Project owner: an organisation picked in Sharing, not free text

| Field             | Value                                                                    |
| ----------------- | ------------------------------------------------------------------------ |
| **Status**        | Implemented (2026-12-23, in conversation)                                |
| **Branch target** | `feature/organisation-owner` → `develop`                                 |
| **Scope**         | `@tricc/core` (`SharingPort`, `MemorySharing`), `@tricc/editor` (`Overview.tsx`, `SharingSettings.tsx`) |
| **Related**       | `20261216-organisations-sharing.md` (Sharing section); tricc_platform `feature/organisation-owner` (the port's two new methods) |

---

## Part I — Issue analysis

### Symptoms

On the platform, Project settings has an **Owner** text field. It reads like the person who owns
the project, but it is free text saved in `tricc.yaml`, unrelated to the organisation the
platform files the project under. The people who own the project are already listed in
Sharing, under *People with access*.

### Expected vs actual

| Expected | Actual |
| -------- | ------ |
| *Organisation owner*, picked from my organisations | *Owner*, free text |
| Next to the sharing options | Between labels and languages |
| Picking it files the project under that organisation | Changes only a label in `tricc.yaml` |

---

## Part II — Fix approach

### 1. Root cause

`ProjectSettings` (`Overview.tsx`) predates organisations: `owner` was a label for finding a
project. The platform's organisation (`projects.organisation_id`, `PATCH organisationId`) had no
place in Project settings.

### 2. Fix

- `SharingPort` gains two optional methods: `organisations(projectId)` (the caller's
  organisations) and `setOrganisation(projectId, id | null)`.
- `SharingSettings` shows **Organisation owner** first: *None (personal)* and the caller's
  organisations (the current one kept even if the caller is not in it). Disabled without
  `project.share`. A change calls `setOrganisation`, then writes `project.owner` in `tricc.yaml`
  (`{ id, name }`, or none) when the caller can write, so exports say the same.
- `ProjectSettings` hides the free-text field when the runtime has a sharing port. The local app
  keeps it, labelled *Organisation owner*. The overview line reads *Organisation owner: …*.

### 3. Tests

`people.test.tsx`: the picker lists *None (personal)* and the caller's organisations, moves the
project and writes `tricc.yaml`, back to none clears it; no picker when the port has no
`setOrganisation`.
