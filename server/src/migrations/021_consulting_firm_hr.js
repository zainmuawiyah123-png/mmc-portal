'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS consulting_firm_employees(
   id TEXT PRIMARY KEY,
   firm_id TEXT NOT NULL REFERENCES consulting_firms(id) ON DELETE CASCADE,
   employee_number TEXT NOT NULL,
   full_name TEXT NOT NULL,
   work_email TEXT,
   phone TEXT,
   job_title TEXT NOT NULL,
   department_name TEXT NOT NULL,
   employment_type TEXT NOT NULL DEFAULT 'full_time' CHECK(employment_type IN ('full_time','part_time','contract','temporary')),
   status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','on_leave','inactive')),
   start_date TEXT,
   notes TEXT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(firm_id,employee_number)
  );
  CREATE INDEX IF NOT EXISTS idx_consulting_employees_firm ON consulting_firm_employees(firm_id,status,full_name);
  CREATE INDEX IF NOT EXISTS idx_consulting_employees_email ON consulting_firm_employees(firm_id,work_email);
 `);
}
module.exports={name:'consulting_firm_hr',up};
