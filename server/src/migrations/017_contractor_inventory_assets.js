'use strict';
function up(db){
 db.exec(\`
  CREATE TABLE IF NOT EXISTS contractor_erp_warehouses(
   id TEXT PRIMARY KEY,
   company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
   code TEXT NOT NULL,name TEXT NOT NULL,address TEXT,
   is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(company_id,id),UNIQUE(company_id,code)
  );
  CREATE TABLE IF NOT EXISTS contractor_erp_items(
   id TEXT PRIMARY KEY,
   company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
   sku TEXT NOT NULL,name TEXT NOT NULL,unit TEXT NOT NULL DEFAULT 'unit',
   item_type TEXT NOT NULL DEFAULT 'material' CHECK(item_type IN ('material','equipment','consumable','spare_part')),
   reorder_level REAL NOT NULL DEFAULT 0 CHECK(reorder_level>=0),
   is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(company_id,id),UNIQUE(company_id,sku)
  );
  CREATE TABLE IF NOT EXISTS contractor_erp_stock_movements(
   id TEXT PRIMARY KEY,
   company_id TEXT NOT NULL,
   warehouse_id TEXT NOT NULL,item_id TEXT NOT NULL,
   movement_type TEXT NOT NULL CHECK(movement_type IN ('opening','receipt','issue','adjustment_in','adjustment_out')),
   quantity REAL NOT NULL CHECK(quantity>0),
   unit_cost REAL NOT NULL DEFAULT 0 CHECK(unit_cost>=0),
   movement_date TEXT NOT NULL,reference TEXT,notes TEXT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   FOREIGN KEY(company_id,warehouse_id) REFERENCES contractor_erp_warehouses(company_id,id) ON DELETE RESTRICT,
   FOREIGN KEY(company_id,item_id) REFERENCES contractor_erp_items(company_id,id) ON DELETE RESTRICT,
   UNIQUE(company_id,id)
  );
  CREATE INDEX IF NOT EXISTS idx_contractor_stock_balance ON contractor_erp_stock_movements(company_id,warehouse_id,item_id,movement_date);
  CREATE TABLE IF NOT EXISTS contractor_erp_fixed_assets(
   id TEXT PRIMARY KEY,
   company_id TEXT NOT NULL REFERENCES contractor_companies(id) ON DELETE CASCADE,
   asset_code TEXT NOT NULL,name TEXT NOT NULL,category TEXT,
   acquisition_date TEXT NOT NULL,acquisition_cost REAL NOT NULL CHECK(acquisition_cost>0),
   currency TEXT NOT NULL CHECK(length(currency)=3),
   useful_life_months INTEGER NOT NULL CHECK(useful_life_months>0),
   residual_value REAL NOT NULL DEFAULT 0 CHECK(residual_value>=0 AND residual_value<=acquisition_cost),
   status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disposed','written_off')),
   location TEXT,notes TEXT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(company_id,id),UNIQUE(company_id,asset_code)
  );
  CREATE TABLE IF NOT EXISTS contractor_erp_asset_depreciation(
   id TEXT PRIMARY KEY,
   company_id TEXT NOT NULL,
   asset_id TEXT NOT NULL,period TEXT NOT NULL,
   amount REAL NOT NULL CHECK(amount>0),
   journal_id TEXT,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),
   FOREIGN KEY(company_id,asset_id) REFERENCES contractor_erp_fixed_assets(company_id,id) ON DELETE RESTRICT,
   FOREIGN KEY(company_id,journal_id) REFERENCES contractor_erp_journals(company_id,id) ON DELETE RESTRICT,
   UNIQUE(company_id,asset_id,period)
  );
  CREATE INDEX IF NOT EXISTS idx_contractor_assets_company ON contractor_erp_fixed_assets(company_id,status);
  CREATE TRIGGER IF NOT EXISTS trg_contractor_stock_tenant_insert
   BEFORE INSERT ON contractor_erp_stock_movements
   WHEN NOT EXISTS(SELECT 1 FROM contractor_erp_warehouses w JOIN contractor_erp_items i ON i.company_id=w.company_id
    WHERE w.id=NEW.warehouse_id AND i.id=NEW.item_id AND w.company_id=NEW.company_id)
   BEGIN SELECT RAISE(ABORT,'Contractor stock movement tenant mismatch'); END;
  CREATE TRIGGER IF NOT EXISTS trg_contractor_stock_tenant_update
   BEFORE UPDATE OF company_id,warehouse_id,item_id ON contractor_erp_stock_movements
   WHEN NOT EXISTS(SELECT 1 FROM contractor_erp_warehouses w JOIN contractor_erp_items i ON i.company_id=w.company_id
    WHERE w.id=NEW.warehouse_id AND i.id=NEW.item_id AND w.company_id=NEW.company_id)
   BEGIN SELECT RAISE(ABORT,'Contractor stock movement tenant mismatch'); END;
  CREATE TRIGGER IF NOT EXISTS trg_contractor_depreciation_tenant_insert
   BEFORE INSERT ON contractor_erp_asset_depreciation
   WHEN NOT EXISTS(SELECT 1 FROM contractor_erp_fixed_assets a WHERE a.id=NEW.asset_id AND a.company_id=NEW.company_id)
   BEGIN SELECT RAISE(ABORT,'Contractor asset depreciation tenant mismatch'); END;
 \`);
}
module.exports={name:'contractor_inventory_assets',up};
