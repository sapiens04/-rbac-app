const express = require("express");
const Role = require("../models/Role");
const User = require("../models/User");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { missingPermissions } = require("../utils/rbac");
const {
  fail, detail, notAllowedFields, isObjectId, parsePaging, parseSort, escapeRegex,
  pageMeta, roleView,
} = require("../utils/http");

const router = express.Router();
router.use(authenticate);

const countUsers = (roleId) => User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });

async function checkPermissionList(perms) {
  if (!Array.isArray(perms) || !perms.every((p) => typeof p === "string"))
    return { status: 400, code: "VALIDATION_ERROR", details: [detail("permissions", "INVALID_TYPE", "permissions phải là mảng mã quyền.")] };
  const known = new Set((await Permission.find({ code: { $in: perms } })).map((p) => p.code));
  const unknown = [...new Set(perms.filter((p) => !known.has(p)))];
  if (unknown.length)
    return { status: 400, code: "PERMISSION_NOT_FOUND", details: unknown.map((p) => detail("permissions", "NOT_FOUND", `Quyền '${p}' không tồn tại.`)) };
  return null;
}

async function loadRole(req, res, next) {
  const role = isObjectId(req.params.roleId) ? await Role.findById(req.params.roleId) : null;
  if (!role) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

router.get("/", requirePermission("roles:read"), async (req, res) => {
  const details = [];
  const { page, limit } = parsePaging(req.query, details);
  const sort = parseSort(req.query.sort || "name", ["name", "code", "createdAt"], details);
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  const filter = req.query.q
    ? { $or: [
        { name: { $regex: escapeRegex(String(req.query.q).trim()), $options: "i" } },
        { code: { $regex: escapeRegex(String(req.query.q).trim()), $options: "i" } },
      ] }
    : {};
  const [roles, totalItems] = await Promise.all([
    Role.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit),
    Role.countDocuments(filter),
  ]);
  const userCounts = await Promise.all(roles.map((role) => countUsers(role._id)));
  res.json({ data: roles.map((role, i) => roleView(role, userCounts[i])), meta: pageMeta(page, limit, totalItems) });
});

router.post("/", requirePermission("roles:create"), async (req, res) => {
  const body = req.body || {};
  const details = notAllowedFields(body, ["code", "name", "description", "permissions"]);
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  const invalid = await checkPermissionList(body.permissions ?? []);
  if (invalid) return fail(res, invalid.status, invalid.code, "Danh sách quyền không hợp lệ.", invalid.details);
  const missing = missingPermissions(body.permissions ?? [], req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể cấp các quyền bạn không có: ${missing.join(", ")}.`);
  if (await Role.exists({ code: String(body.code || "").trim() }))
    return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã được sử dụng.");
  const role = await Role.create({ code: body.code, name: body.name, description: body.description, permissions: body.permissions ?? [] });
  res.status(201).location(`${req.baseUrl}/${role._id}`).json(roleView(role, 0));
});

router.patch("/:roleId", requirePermission("roles:update"), loadRole, async (req, res) => {
  const body = req.body || {};
  const details = notAllowedFields(body, ["name", "description"]);
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  for (const key of ["name", "description"]) if (key in body) req.role[key] = body[key];
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

router.get("/:roleId", requirePermission("roles:read"), loadRole, async (req, res) => {
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

router.get("/:roleId/permissions", requirePermission("roles:read"), loadRole, async (req, res) => {
  const permissions = await Permission.find({ code: { $in: req.role.permissions } }).lean();
  res.json({
    data: permissions.map(({ code, resource, action, description }) => ({ code, resource, action, description })),
    meta: { totalItems: permissions.length },
  });
});

router.delete("/:roleId", requirePermission("roles:delete"), loadRole, async (req, res) => {
  if (req.role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể xóa vai trò hệ thống.");
  if (await countUsers(req.role._id)) return fail(res, 409, "ROLE_IN_USE", "Không thể xóa vai trò đang được người dùng sử dụng.");
  await req.role.deleteOne();
  res.status(204).end();
});

router.put("/:roleId/permissions", requirePermission("roles:update"), loadRole, async (req, res) => {
  const permissions = req.body?.permissions;
  const invalid = await checkPermissionList(permissions);
  if (invalid) return fail(res, invalid.status, invalid.code, "Danh sách quyền không hợp lệ.", invalid.details);
  if (req.role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể thay đổi quyền của vai trò hệ thống.");
  const nextPermissions = new Set(permissions);
  const currentPermissions = new Set(req.role.permissions);
  const changed = [
    ...req.role.permissions.filter((permission) => !nextPermissions.has(permission)),
    ...permissions.filter((permission) => !currentPermissions.has(permission)),
  ];
  const missing = missingPermissions(changed, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể thay đổi bộ quyền vì bạn không có quyền: ${missing.join(", ")}.`);
  req.role.permissions = [...nextPermissions];
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

module.exports = router;
