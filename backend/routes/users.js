const express = require("express"); 
const bcrypt = require("bcryptjs"); 
const User = require("../models/User"); 
const Role = require("../models/Role"); 
const { authenticate, requirePermission } = require("../middleware/auth"); 
const { missingPermissions, isLastSuperAdmin } = require("../utils/rbac"); 
const { fail, detail, notAllowedFields, isObjectId, parsePaging, parseSort, 
escapeRegex, pageMeta, userView, roleSummary } = require("../utils/http"); 
  
const router = express.Router(); 
router.use(authenticate); // mọi endpoint dưới đây đều cần đăng nhập 
  
// Middleware nạp user theo :userId (bỏ qua user đã xóa mềm) 
async function loadUser(req, res, next) { 
  const { userId } = req.params; 
  const user = isObjectId(userId) 
    ? await User.findOne({ _id: userId, status: { $ne: "deleted" } }).populate("roles") 
    : null; 
  if (!user) return fail(res, 404, "USER_NOT_FOUND", "Không tìm thấy người dùng."); 
  req.target = user; 
  next(); 
} 

async function loadRole(req, res, next) { 
  const { roleId } = req.params; 
  const role = isObjectId(roleId) 
    ? await Role.findById(roleId)
    : null; 
  if (!role) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò."); 
  req.role = role; 
  next(); 
} 
  
router.get("/", requirePermission("users:read"), async (req, res) => {
  const q = req.query;
  const details = [];
  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(q.sort || "-createdAt", ["fullName", "email", "createdAt", "lastLoginAt"], details);
  if (q.status && !["active", "locked"].includes(q.status))
    details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
  if (q.roleId && !isObjectId(q.roleId))
    details.push(detail("roleId", "INVALID_VALUE", "roleId phải là ObjectId hợp lệ."));
  if (q.q !== undefined && String(q.q).trim().length < 2)
    details.push(detail("q", "INVALID_VALUE", "q phải có tối thiểu 2 ký tự."));
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = { status: q.status || { $ne: "deleted" } };
  if (q.roleId) filter.roles = q.roleId; // mảng chứa phần tử roleId
  if (q.q) {
    const re = { $regex: escapeRegex(String(q.q).trim()), $options: "i" };
    filter.$or = [{ fullName: re }, { email: re }];
  }

  const [items, totalItems] = await Promise.all([
    User.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit).populate("roles"),
    User.countDocuments(filter),
  ]);
  res.json({ data: items.map(userView), meta: pageMeta(page, limit, totalItems) });
});


router.post("/", requirePermission("users:create"), async (req, res) => { /* 2.4 
*/ }); 
router.get("/:userId", requirePermission("users:read"), loadUser, (req, res) => res.json(userView(req.target))); 
router.patch("/:userId", requirePermission("users:update"), loadUser, async (req, res) => { /* 2.5 */ }); 
router.delete("/:userId", requirePermission("users:delete"), loadUser, async (req, res) => { /* 2.6 */ }); 
router.get("/:userId/roles", requirePermission("users:read"), loadUser, (req, res) => { /* TODO */ }); 
router.put("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, 
loadRole, async (req, res) => { /* 2.7 */ }); 
router.delete("/:userId/roles/:roleId", requirePermission("roles:assign"), 
loadUser, loadRole, async (req, res) => { /* 2.7 */ }); 
  
module.exports = router;