'use strict';
function up(db){
 db.exec(`
  CREATE TABLE IF NOT EXISTS erp_warehouses(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   code TEXT NOT NULL,name TEXT NOT NULL,name_en TEXT,address TEXT,is_active INTEGER NOT NULL DEFAULT 1,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,code)
  );
  CREATE TABLE IF NOT EXISTS erp_inventory_items(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   sku TEXT NOT NULL,name TEXT NOT NULL,name_en TEXT,unit TEXT NOT NULL DEFAULT 'unit',
   item_type TEXT NOT NULL DEFAULT 'material' CHECK(item_type IN ('material','equipment','consumable','spare_part')),
   reorder_level REAL NOT NULL DEFAULT 0 CHECK(reorder_level>=0),
   is_active INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,sku)
  );
  CREATE TABLE IF NOT EXISTS erp_stock_movements(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id) ON DELETE RESTRICT,
   item_id TEXT NOT NULL REFERENCES erp_inventory_items(id) ON DELETE RESTRICT,
   movement_type TEXT NOT NULL CHECK(movement_type IN ('opening','receipt','issue','transfer_in','transfer_out','adjustment')),
   quantity REAL NOT NULL CHECK(quantity>0),unit_cost REAL NOT NULL DEFAULT 0 CHECK(unit_cost>=0),
   movement_date TEXT NOT NULL,reference TEXT,notes TEXT,
   created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL DEFAULT(unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_erp_stock_balance ON erp_stock_movements(org_id,warehouse_id,item_id,movement_date);
  CREATE TABLE IF NOT EXISTS erp_fixed_assets(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   asset_code TEXT NOT NULL,name TEXT NOT NULL,name_en TEXT,category TEXT,
   acquisition_date TEXT NOT NULL,acquisition_cost REAL NOT NULL CHECK(acquisition_cost>0),
   currency TEXT NOT NULL CHECK(length(currency)=3),useful_life_months INTEGER NOT NULL CHECK(useful_life_months>0),
   residual_value REAL NOT NULL DEFAULT 0 CHECK(residual_value>=0 AND residual_value<=acquisition_cost),
   status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disposed','written_off')),
   location TEXT,notes TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
   UNIQUE(org_id,asset_code)
  );
  CREATE TABLE IF NOT EXISTS erp_asset_depreciation(
   id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
   asset_id TEXT NOT NULL REFERENCES erp_fixed_assets(id) ON DELETE RESTRICT,
   period TEXT NOT NULL,amount REAL NOT NULL CHECK(amount>0),
   journal_id TEXT REFERENCES erp_journals(id) ON DELETE RESTRICT,
   created_at INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(asset_id,period)
  );
  CREATE INDEX IF NOT EXISTS idx_erp_assets_org_status ON erp_fixed_assets(org_id,status);
  CREATE TRIGGER IF NOT EXISTS erp_warehouse_org_insert BEFORE INSERT ON erp_warehouses
   WHEN NOT EXISTS(SELECT 1 FROM organizations o WHERE o.id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP warehouse organization mismatch'); END;
  CREATE TRIGGER IF NOT EXISTS erp_item_org_insert BEFORE INSERT ON erp_inventory_items
   WHEN NOT EXISTS(SELECT 1 FROM organizations o WHERE o.id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP inventory item organization mismatch'); END;
  CREATE TRIGGER IF NOT EXISTS erp_stock_tenant_insert BEFORE INSERT ON erp_stock_movements
   WHEN NOT EXISTS(SELECT 1 FROM erp_warehouses w JOIN erp_inventory_items i ON i.org_id=w.org_id
     WHERE w.id=NEW.warehouse_id AND i.id=NEW.item_id AND w.org_id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP stock movement must use same organization'); END;
  CREATE TRIGGER IF NOT EXISTS erp_stock_tenant_update BEFORE UPDATE OF org_id,warehouse_id,item_id ON erp_stock_movements
   WHEN NOT EXISTS(SELECT 1 FROM erp_warehouses w JOIN erp_inventory_items i ON i.org_id=w.org_id
     WHERE w.id=NEW.warehouse_id AND i.id=NEW.item_id AND w.org_id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP stock movement must use same organization'); END;
  CREATE TRIGGER IF NOT EXISTS erp_asset_org_insert BEFORE INSERT ON erp_fixed_assets
   WHEN NOT EXISTS(SELECT 1 FROM organizations o WHERE o.id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP asset organization mismatch'); END;
  CREATE TRIGGER IF NOT EXISTS erp_asset_depreciation_tenant_insert BEFORE INSERT ON erp_asset_depreciation
   WHEN NOT EXISTS(SELECT 1 FROM erp_fixed_assets a WHERE a.id=NEW.asset_id AND a.org_id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP asset depreciation must use same organization'); END;
  CREATE TRIGGER IF NOT EXISTS erp_asset_depreciation_tenant_update BEFORE UPDATE OF org_id,asset_id ON erp_asset_depreciation
   WHEN NOT EXISTS(SELECT 1 FROM erp_fixed_assets a WHERE a.id=NEW.asset_id AND a.org_id=NEW.org_id)
   BEGIN SELECT RAISE(ABORT,'ERP asset depreciation must use same organization'); END;
 `);
}
module.exports={name:'erp_inventory_assets',up};
