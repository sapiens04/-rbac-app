# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Context: graded course assignment (IT4409, HUST)

This repo is a student exercise ("Ex3 – Fullstack RBAC"). The full spec is the PDF one level up: `../Ex3. Fullstack RBAC - 20261.pdf` (Vietnamese). The spec is the source of truth. Field names, URIs, status codes and error codes must match it **exactly**. The instructor grades the backend with automated tests and their own database/frontend, and grades the frontend against their own mock backend, so any deviation breaks integration.

**Academic-integrity rule from the spec:** students MAY ask AI about errors, concepts and syntax. They MAY NOT have AI generate the whole codebase, and the instructor will quiz them on the code. Default to explaining, debugging and reviewing. Write substantial code only when the user explicitly asks for it, and keep changes scoped to what they asked.

Other hard rules from the spec:
- Use `async/await` everywhere (backend and frontend). Never chain `.then()`.
- Seed data must use real names/emails: the student first as `super-admin`, project-group members as `user-manager`/`auditor`, classmates as `member`, plus at least one custom (non-system) role assigned to someone. Don't invent these. Ask the user.

## Layout & commands

- `backend/`: Node.js + Express 5 + Mongoose (CommonJS). Run commands from `backend/`:
  - `npm run dev`: `node --watch server.js`
  - `npm start`: run the server (default port 3001)
  - `npm run seed`: `node seed.js`. **It wipes and recreates** the permissions/roles/users collections.
  - Config comes from `backend/.env`. Copy it from `.env.example`. It sets `PORT`, `MONGODB_URI` (DB name `it4409_rbac`), `JWT_SECRET`, `ACCESS_TOKEN_TTL`, and `CORS_ORIGINS`. `.env` is gitignored and must not be committed.
- `frontend/index.html`: a single file using React 18 UMD + Babel standalone + Axios from CDN, with no build step. Serve it with VS Code Live Server at `http://127.0.0.1:5500`. Opening it as `file://` gets blocked by CORS (origin `null`).
- There is no test runner or linter. Verification is a Postman collection covering test cases T01–T24 from spec §IV.1. It is a deliverable, with 4 tokens: super-admin, user-manager, auditor, member.

## Backend architecture (spec §III, Bước 1–2)

```
server.js            CORS allow-list (exposes Location), express.json, routes under /api/v1, JSON 404, central error handler
middleware/auth.js   authenticate (Bearer JWT → load user + roles from DB → req.user, req.permissions Set), requirePermission(...codes)
routes/auth.js       POST /auth/tokens, GET /me
routes/users.js      /users CRUD (soft delete) + /users/:userId/roles[/:roleId]
routes/roles.js      /roles CRUD + /roles/:roleId/permissions
routes/permissions.js GET /permissions (read-only catalog from seed)
utils/http.js        fail(), detail(), notAllowedFields(), isObjectId, parsePaging, parseSort, escapeRegex, pageMeta, userView/roleView/roleSummary
utils/rbac.js        missingPermissions(codes, mySet), isLastSuperAdmin(user)
models/              Permission, Role (code immutable, isSystem), User (passwordHash select:false, roles: [ObjectId ref Role], status active|locked|deleted)
```

Key invariants that span files:
- **The JWT carries only `sub`.** Effective permissions are the union of the user's roles' `permissions` and are re-read from the DB on every request in `authenticate`. Revoking a role takes effect immediately (BR-07). Never trust role info from the client body or headers (BR-09).
- **Authorization goes through permissions, never role names.** Use `requirePermission("users:create")` or `req.permissions.has(...)`. No `if (role === "admin")` checks anywhere.
- **Response shapes:** single resource → the object itself. Lists → `{ data, meta: { page, limit, totalItems, totalPages } }`. Errors → `{ error: { code, message, details? } }` via `fail()`. Delete and role assign/unassign → `204` with no body. Create → `201` plus a `Location` header. Always serialize through `userView`/`roleView` (`id` not `_id`, never `passwordHash`/`__v`, roles populated as `{id, code, name}`).
- **Error handler mapping:** `entity.parse.failed` → 400 MALFORMED_JSON. Mongoose `ValidationError` → 400 VALIDATION_ERROR with details. Duplicate key `11000` → 409 EMAIL_ALREADY_EXISTS / ROLE_CODE_EXISTS, chosen via `err.keyPattern`. Everything else → 500 INTERNAL_ERROR with no stack trace.
- **403 vs 409:** 403 means the *caller* isn't allowed (FORBIDDEN, PRIVILEGE_ESCALATION, SELF_ACTION_FORBIDDEN, ACCOUNT_LOCKED). 409 means the *data state* forbids it (LAST_SUPER_ADMIN, SYSTEM_ROLE_PROTECTED, ROLE_IN_USE, duplicates).
- **Business rules:**
  - Anti-escalation: a caller can only assign/unassign roles, or grant role permissions, that they hold themselves. Use `missingPermissions`.
  - No self lock/delete/unassign.
  - At least one active super-admin must always remain.
  - System roles can't be deleted and their permissions can't change.
  - Roles still in use can't be deleted.
  - Locked users get 403 on login. Deleted users are treated as nonexistent (404 / 401).
- **Input handling:**
  - Allow-list body fields with `notAllowedFields` → `FIELD_NOT_ALLOWED`.
  - Validate ObjectIds before querying. Bad ids → 404, not a 500 CastError.
  - Escape `q` before `$regex`.
  - Run `find` and `countDocuments` with `Promise.all`, and add `_id: 1` to sort for stable paging.
  - Update with `save()` after assigning only the fields that were sent, so PATCH never nulls missing fields.
  - Use idempotent `$addToSet`/`$pull` for role assignment.
- Users with no roles specified get `member`. `userCount` on a role counts non-deleted users holding it.

Full endpoint table, permission matrix (super-admin / user-manager / auditor / member) and error-code list: spec §II.1.5, §II.3, §V.1.

## Frontend architecture (spec §II.4, §III Bước 3)

- Single `index.html`. Component tree: `App` (me, tab, toast) → `LoginPage` | header + permission-filtered tabs → `UsersPage` (SearchBar w/ 400 ms debounce, filters, `UserTable`, Pagination, `UserModal`, `RoleAssignModal`), `RolesPage` (`RoleModal`), `MyProfile`, `Toast`.
- One `axios` instance with `API_BASE` (switching to the instructor's mock server must only change this constant).
  - The request interceptor alone attaches `Authorization`. Never set it in components.
  - The response interceptor normalizes errors to `{status, code, message, details}`. Network errors get `status: 0`.
  - On a 401 outside `/auth/tokens`, it clears the token and dispatches the `auth:expired` window event.
- Token lives in `sessionStorage` (`rbac_token`). UI visibility comes from `me.permissions` via `can(me, perm)`. Hiding buttons is UX only. Security is enforced by the backend.
- After any mutation, refetch the list. Never patch local state.
  - On a 403, also reload `/me`.
  - Edit modals PATCH only the changed fields.
  - `RoleAssignModal` diffs against the user's initial roles and sends parallel PUT/DELETE requests with `Promise.allSettled`, reporting each failure.
  - Disable Save while a request is in flight.
  - Deleting the last row on the last page steps back one page.
- Responsive breakpoint is 768px: the table scrolls horizontally, modals are 95% wide, and tap targets are at least 44×44px.
