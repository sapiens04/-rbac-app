require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PERMISSIONS = [
  ["users:read", "Xem danh sách và chi tiết người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa thông tin, khóa/mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem role và quyền của role"],
  ["roles:create", "Tạo role"],
  ["roles:update", "Sửa role, thay bộ quyền của role"],
  ["roles:delete", "Xóa role"],
  ["roles:assign", "Gán / gỡ role cho người dùng"],
  ["permissions:read", "Xem danh mục quyền"],
].map(([code, description]) => ({
  code,
  resource: code.split(":")[0],
  action: code.split(":")[1],
  description,
}));

// Ma trận quyền theo mục II.1.5 của đề
const ROLES = [
  {
    code: "super-admin", name: "Quản trị viên tối cao", isSystem: true,
    description: "Toàn quyền hệ thống",
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: "user-manager", name: "Quản lý người dùng", isSystem: true,
    description: "Quản lý người dùng và gán vai trò",
    permissions: ["users:read", "users:create", "users:update", "roles:read", "roles:assign", "permissions:read"],
  },
  {
    code: "auditor", name: "Kiểm toán viên", isSystem: true,
    description: "Chỉ xem người dùng, vai trò và quyền",
    permissions: ["users:read", "roles:read", "permissions:read"],
  },
  {
    code: "member", name: "Thành viên", isSystem: true,
    description: "Người dùng thông thường",
    permissions: [],
  },
  // Vai trò tự tạo (isSystem = false), phải được gán cho ít nhất 1 người
  {
    code: "tro-giang", name: "Trợ giảng", isSystem: false,
    description: "Hỗ trợ xem danh sách người dùng",
    permissions: ["users:read", "roles:read"],
  },
];

// ===================== ĐIỀN DỮ LIỆU THẬT (mục 1.11) =====================
// - Bản thân: vị trí ĐẦU TIÊN, super-admin, đúng họ tên + email sinh viên
// - Thành viên nhóm BTL: ít nhất 1 user-manager, 1 auditor (đúng tên, email)
// - Các bạn ngồi xung quanh: member (đúng tên)
// - Ít nhất 1 người mang vai trò tự tạo "tro-giang"
// phone: null hoặc dạng E.164 "+84912345678"
const USERS = [
  { email: "dung.nh225291@sis.hust.edu.vn", fullName: "Nguyễn Hữu Dũng", phone: "+84862365593", password: "Admin@2026", roles: ["super-admin"] },
  { email: "hoa.lx225319@sis.hust.edu.vn", fullName: "Lê Xuân Hòa", phone: null, password: "Manager@2026", roles: ["user-manager"] },
  { email: "khanh.pq225138@sis.hust.edu.vn", fullName: "Phạm Quốc Khánh", phone: null, password: "Auditor@2026", roles: ["auditor"] },
  { email: "huy.lq225333@sis.hust.edu.vn", fullName: "Lê Quang Huy", phone: null, password: "Member@2026", roles: ["member"] },
  { email: "loi.tb225358@sis.hust.edu.vn", fullName: "Trần Bá Lợi", phone: null, password: "Member@2026", roles: ["member", "tro-giang"] },
   { email: "gv.admin@rbac.test",   fullName: "GV Super Admin",  phone: null, password: "Gv@Admin2026",   roles: ["super-admin"] },
  { email: "gv.manager@rbac.test", fullName: "GV User Manager", phone: null, password: "Gv@Manager2026", roles: ["user-manager"] },
  { email: "gv.auditor@rbac.test", fullName: "GV Auditor",      phone: null, password: "Gv@Auditor2026", roles: ["auditor"] },
  { email: "gv.member@rbac.test",  fullName: "GV Member",       phone: null, password: "Gv@Member2026",  roles: ["member"] },
];
// =======================================================================

(async () => {
  const unfilled = USERS.filter((u) => /[<>]/.test(u.email + u.fullName));
  if (unfilled.length) {
    console.error(`Còn ${unfilled.length} người dùng chưa điền dữ liệu thật trong seed.js (mảng USERS).`);
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGODB_URI);
    await Promise.all([Permission.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
    await Promise.all([Permission.init(), Role.init(), User.init()]); // tạo unique index

    await Permission.insertMany(PERMISSIONS);
    const roles = await Role.insertMany(ROLES);
    const roleId = Object.fromEntries(roles.map((r) => [r.code, r._id]));

    for (const u of USERS) {
      await User.create({
        email: u.email,
        fullName: u.fullName,
        phone: u.phone ?? null,
        passwordHash: await bcrypt.hash(u.password, 10),
        roles: u.roles.map((code) => roleId[code]),
      });
    }
    console.log(`Đã tạo ${PERMISSIONS.length} quyền, ${roles.length} role, ${USERS.length} người dùng.`);
  } catch (err) {
    console.error("Seed lỗi:", err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
