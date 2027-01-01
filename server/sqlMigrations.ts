import crypto from 'node:crypto';
import type sql from 'mssql';

export interface SqlMigrationDefinition {
  version: number;
  name: string;
  description: string;
  statements: string[];
}

export interface AppliedMigrationRecord {
  version: number;
  name: string;
  checksum: string;
  appliedAt: string;
}

/**
 * Versioned relational SQL Server schema migrations.
 * Rules enforced:
 * - Pure relational tables (NO JSON `payload` column)
 * - Monetary amounts use DECIMAL(19,0)
 * - Optimistic concurrency uses ROWVERSION
 * - Foreign keys, indexes, and UNIQUE constraints on document numbers
 */
export const SQL_MIGRATIONS: SqlMigrationDefinition[] = [
  {
    version: 1,
    name: '001_core_auth_and_master',
    description: 'ایجاد جداول شعبه، انبار، گروه‌ها، کاربران scrypt، نشست‌ها، تنظیمات، شمارنده‌ها و گزارش ممیزی',
    statements: [
      `IF OBJECT_ID(N'dbo.branches', N'U') IS NULL
      CREATE TABLE dbo.branches (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(32) NOT NULL,
        name NVARCHAR(160) NOT NULL,
        address NVARCHAR(400) NULL,
        phone NVARCHAR(64) NULL,
        is_default BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_branches_code UNIQUE (code)
      );`,

      `IF OBJECT_ID(N'dbo.warehouses', N'U') IS NULL
      CREATE TABLE dbo.warehouses (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        branch_id NVARCHAR(64) NOT NULL,
        code NVARCHAR(32) NOT NULL,
        name NVARCHAR(160) NOT NULL,
        warehouse_type NVARCHAR(32) NOT NULL DEFAULT N'main',
        is_default BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_warehouses_code UNIQUE (code),
        CONSTRAINT FK_warehouses_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_warehouses_branch' AND object_id = OBJECT_ID(N'dbo.warehouses'))
      CREATE INDEX IX_warehouses_branch ON dbo.warehouses(branch_id);`,

      `IF OBJECT_ID(N'dbo.user_groups', N'U') IS NULL
      CREATE TABLE dbo.user_groups (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        name NVARCHAR(120) NOT NULL,
        description NVARCHAR(300) NULL,
        is_system BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_user_groups_name UNIQUE (name)
      );`,

      `IF OBJECT_ID(N'dbo.user_group_permissions', N'U') IS NULL
      CREATE TABLE dbo.user_group_permissions (
        group_id NVARCHAR(64) NOT NULL,
        permission_key NVARCHAR(80) NOT NULL,
        is_allowed BIT NOT NULL DEFAULT 1,
        CONSTRAINT PK_user_group_permissions PRIMARY KEY (group_id, permission_key),
        CONSTRAINT FK_ugp_group FOREIGN KEY (group_id) REFERENCES dbo.user_groups(id) ON DELETE CASCADE
      );`,

      `IF OBJECT_ID(N'dbo.users', N'U') IS NULL
      CREATE TABLE dbo.users (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        username NVARCHAR(80) NOT NULL,
        full_name NVARCHAR(160) NOT NULL,
        email NVARCHAR(160) NULL,
        phone NVARCHAR(64) NULL,
        group_id NVARCHAR(64) NOT NULL,
        default_branch_id NVARCHAR(64) NULL,
        device_mode NVARCHAR(16) NOT NULL DEFAULT N'desktop',
        permission_mode NVARCHAR(16) NOT NULL DEFAULT N'group',
        password_hash NVARCHAR(256) NOT NULL,
        password_salt NVARCHAR(128) NOT NULL,
        password_algo NVARCHAR(32) NOT NULL DEFAULT N'scrypt',
        password_params NVARCHAR(80) NOT NULL DEFAULT N'N=16384,r=8,p=1,k=64',
        is_admin BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        must_change_password BIT NOT NULL DEFAULT 0,
        failed_login_count INT NOT NULL DEFAULT 0,
        locked_until DATETIME2 NULL,
        last_login_at DATETIME2 NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_users_username UNIQUE (username),
        CONSTRAINT CK_users_device_mode CHECK (device_mode IN (N'desktop', N'mobile')),
        CONSTRAINT CK_users_permission_mode CHECK (permission_mode IN (N'group', N'custom')),
        CONSTRAINT FK_users_group FOREIGN KEY (group_id) REFERENCES dbo.user_groups(id),
        CONSTRAINT FK_users_branch FOREIGN KEY (default_branch_id) REFERENCES dbo.branches(id)
      );`,

      `IF OBJECT_ID(N'dbo.user_custom_permissions', N'U') IS NULL
      CREATE TABLE dbo.user_custom_permissions (
        user_id NVARCHAR(64) NOT NULL,
        permission_key NVARCHAR(80) NOT NULL,
        is_allowed BIT NOT NULL DEFAULT 1,
        CONSTRAINT PK_user_custom_permissions PRIMARY KEY (user_id, permission_key),
        CONSTRAINT FK_ucp_user FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE
      );`,

      `IF OBJECT_ID(N'dbo.user_sessions', N'U') IS NULL
      CREATE TABLE dbo.user_sessions (
        token_hash CHAR(64) NOT NULL PRIMARY KEY,
        user_id NVARCHAR(64) NOT NULL,
        station_client_id NVARCHAR(100) NULL,
        ip_address NVARCHAR(64) NULL,
        user_agent NVARCHAR(256) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        expires_at DATETIME2 NOT NULL,
        revoked_at DATETIME2 NULL,
        CONSTRAINT FK_user_sessions_user FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_user_sessions_user' AND object_id = OBJECT_ID(N'dbo.user_sessions'))
      CREATE INDEX IX_user_sessions_user ON dbo.user_sessions(user_id, expires_at);`,

      `IF OBJECT_ID(N'dbo.app_settings', N'U') IS NULL
      CREATE TABLE dbo.app_settings (
        setting_key NVARCHAR(100) NOT NULL PRIMARY KEY,
        setting_value NVARCHAR(1000) NULL,
        value_type NVARCHAR(24) NOT NULL DEFAULT N'string',
        updated_by NVARCHAR(64) NULL,
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT FK_app_settings_user FOREIGN KEY (updated_by) REFERENCES dbo.users(id)
      );`,

      `IF OBJECT_ID(N'dbo.document_counters', N'U') IS NULL
      CREATE TABLE dbo.document_counters (
        counter_key NVARCHAR(64) NOT NULL PRIMARY KEY,
        prefix NVARCHAR(16) NOT NULL,
        next_value BIGINT NOT NULL,
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT CK_document_counters_positive CHECK (next_value >= 1)
      );`,

      `IF OBJECT_ID(N'dbo.audit_logs', N'U') IS NULL
      CREATE TABLE dbo.audit_logs (
        id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        actor_user_id NVARCHAR(64) NULL,
        action NVARCHAR(80) NOT NULL,
        entity_type NVARCHAR(64) NOT NULL,
        entity_id NVARCHAR(128) NULL,
        summary NVARCHAR(500) NOT NULL,
        ip_address NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_audit_logs_created' AND object_id = OBJECT_ID(N'dbo.audit_logs'))
      CREATE INDEX IX_audit_logs_created ON dbo.audit_logs(created_at DESC);`,
    ],
  },
  {
    version: 2,
    name: '002_relational_domain_core',
    description: 'ساخت جداول رابطه‌ای کالا، طرف‌حساب، فاکتور، انبار، خزانه، چک و اسناد حسابداری با مبالغ DECIMAL(19,0) و rowversion',
    statements: [
      `IF OBJECT_ID(N'dbo.contacts', N'U') IS NULL
      CREATE TABLE dbo.contacts (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(32) NOT NULL,
        full_name NVARCHAR(200) NOT NULL,
        contact_type NVARCHAR(24) NOT NULL,
        phone NVARCHAR(64) NULL,
        mobile NVARCHAR(64) NULL,
        national_id NVARCHAR(32) NULL,
        economic_code NVARCHAR(32) NULL,
        address NVARCHAR(500) NULL,
        opening_balance DECIMAL(19,0) NOT NULL DEFAULT 0,
        credit_limit DECIMAL(19,0) NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_contacts_code UNIQUE (code),
        CONSTRAINT CK_contacts_type CHECK (contact_type IN (N'customer', N'supplier', N'both', N'staff'))
      );`,

      `IF OBJECT_ID(N'dbo.products', N'U') IS NULL
      CREATE TABLE dbo.products (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        sku NVARCHAR(64) NOT NULL,
        barcode NVARCHAR(64) NULL,
        name NVARCHAR(220) NOT NULL,
        category NVARCHAR(120) NOT NULL DEFAULT N'عمومی',
        unit NVARCHAR(40) NOT NULL DEFAULT N'عدد',
        purchase_price DECIMAL(19,0) NOT NULL DEFAULT 0,
        sale_price DECIMAL(19,0) NOT NULL DEFAULT 0,
        wholesale_price DECIMAL(19,0) NULL,
        stock DECIMAL(19,4) NOT NULL DEFAULT 0,
        min_stock DECIMAL(19,4) NOT NULL DEFAULT 0,
        default_warehouse_id NVARCHAR(64) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_products_sku UNIQUE (sku),
        CONSTRAINT FK_products_warehouse FOREIGN KEY (default_warehouse_id) REFERENCES dbo.warehouses(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_products_barcode' AND object_id = OBJECT_ID(N'dbo.products'))
      CREATE INDEX IX_products_barcode ON dbo.products(barcode) WHERE barcode IS NOT NULL;`,

      `IF OBJECT_ID(N'dbo.warehouse_stock', N'U') IS NULL
      CREATE TABLE dbo.warehouse_stock (
        warehouse_id NVARCHAR(64) NOT NULL,
        product_id NVARCHAR(64) NOT NULL,
        quantity DECIMAL(19,4) NOT NULL DEFAULT 0,
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT PK_warehouse_stock PRIMARY KEY (warehouse_id, product_id),
        CONSTRAINT FK_whstock_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_whstock_product FOREIGN KEY (product_id) REFERENCES dbo.products(id)
      );`,

      `IF OBJECT_ID(N'dbo.financial_accounts', N'U') IS NULL
      CREATE TABLE dbo.financial_accounts (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(32) NOT NULL,
        name NVARCHAR(160) NOT NULL,
        account_type NVARCHAR(32) NOT NULL,
        bank_name NVARCHAR(120) NULL,
        account_number NVARCHAR(80) NULL,
        opening_balance DECIMAL(19,0) NOT NULL DEFAULT 0,
        current_balance DECIMAL(19,0) NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_financial_accounts_code UNIQUE (code),
        CONSTRAINT CK_financial_accounts_type CHECK (account_type IN (N'cash', N'pos_bank', N'card_to_card_bank'))
      );`,

      `IF OBJECT_ID(N'dbo.invoices', N'U') IS NULL
      CREATE TABLE dbo.invoices (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        invoice_number NVARCHAR(64) NOT NULL,
        invoice_type NVARCHAR(16) NOT NULL,
        invoice_date DATE NOT NULL,
        contact_id NVARCHAR(64) NOT NULL,
        branch_id NVARCHAR(64) NULL,
        warehouse_id NVARCHAR(64) NULL,
        subtotal DECIMAL(19,0) NOT NULL DEFAULT 0,
        discount DECIMAL(19,0) NOT NULL DEFAULT 0,
        tax_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
        tax_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        total_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        paid_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        notes NVARCHAR(600) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_invoices_number UNIQUE (invoice_number),
        CONSTRAINT CK_invoices_type CHECK (invoice_type IN (N'sale', N'purchase')),
        CONSTRAINT FK_invoices_contact FOREIGN KEY (contact_id) REFERENCES dbo.contacts(id),
        CONSTRAINT FK_invoices_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
        CONSTRAINT FK_invoices_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_invoices_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_invoices_date_type' AND object_id = OBJECT_ID(N'dbo.invoices'))
      CREATE INDEX IX_invoices_date_type ON dbo.invoices(invoice_date DESC, invoice_type);`,

      `IF OBJECT_ID(N'dbo.invoice_items', N'U') IS NULL
      CREATE TABLE dbo.invoice_items (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        invoice_id NVARCHAR(64) NOT NULL,
        product_id NVARCHAR(64) NOT NULL,
        warehouse_id NVARCHAR(64) NULL,
        quantity DECIMAL(19,4) NOT NULL,
        unit_price DECIMAL(19,0) NOT NULL,
        unit_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        line_discount DECIMAL(19,0) NOT NULL DEFAULT 0,
        line_total DECIMAL(19,0) NOT NULL,
        CONSTRAINT FK_invoice_items_invoice FOREIGN KEY (invoice_id) REFERENCES dbo.invoices(id) ON DELETE CASCADE,
        CONSTRAINT FK_invoice_items_product FOREIGN KEY (product_id) REFERENCES dbo.products(id),
        CONSTRAINT FK_invoice_items_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_invoice_items_invoice' AND object_id = OBJECT_ID(N'dbo.invoice_items'))
      CREATE INDEX IX_invoice_items_invoice ON dbo.invoice_items(invoice_id);`,

      `IF OBJECT_ID(N'dbo.inventory_vouchers', N'U') IS NULL
      CREATE TABLE dbo.inventory_vouchers (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        voucher_number NVARCHAR(64) NOT NULL,
        voucher_kind NVARCHAR(32) NOT NULL,
        voucher_date DATE NOT NULL,
        warehouse_id NVARCHAR(64) NOT NULL,
        total_value DECIMAL(19,0) NOT NULL DEFAULT 0,
        description NVARCHAR(500) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_inventory_vouchers_number UNIQUE (voucher_number),
        CONSTRAINT FK_inv_vouchers_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_inv_vouchers_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF OBJECT_ID(N'dbo.inventory_voucher_items', N'U') IS NULL
      CREATE TABLE dbo.inventory_voucher_items (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        voucher_id NVARCHAR(64) NOT NULL,
        product_id NVARCHAR(64) NOT NULL,
        quantity DECIMAL(19,4) NOT NULL,
        unit_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        line_value DECIMAL(19,0) NOT NULL DEFAULT 0,
        CONSTRAINT FK_ivi_voucher FOREIGN KEY (voucher_id) REFERENCES dbo.inventory_vouchers(id) ON DELETE CASCADE,
        CONSTRAINT FK_ivi_product FOREIGN KEY (product_id) REFERENCES dbo.products(id)
      );`,

      `IF OBJECT_ID(N'dbo.warehouse_transfers', N'U') IS NULL
      CREATE TABLE dbo.warehouse_transfers (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        transfer_number NVARCHAR(64) NOT NULL,
        transfer_date DATE NOT NULL,
        from_warehouse_id NVARCHAR(64) NOT NULL,
        to_warehouse_id NVARCHAR(64) NOT NULL,
        status NVARCHAR(24) NOT NULL DEFAULT N'completed',
        total_value DECIMAL(19,0) NOT NULL DEFAULT 0,
        notes NVARCHAR(500) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_warehouse_transfers_number UNIQUE (transfer_number),
        CONSTRAINT FK_wt_from FOREIGN KEY (from_warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_wt_to FOREIGN KEY (to_warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_wt_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF OBJECT_ID(N'dbo.warehouse_transfer_items', N'U') IS NULL
      CREATE TABLE dbo.warehouse_transfer_items (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        transfer_id NVARCHAR(64) NOT NULL,
        product_id NVARCHAR(64) NOT NULL,
        quantity DECIMAL(19,4) NOT NULL,
        unit_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        line_value DECIMAL(19,0) NOT NULL DEFAULT 0,
        CONSTRAINT FK_wti_transfer FOREIGN KEY (transfer_id) REFERENCES dbo.warehouse_transfers(id) ON DELETE CASCADE,
        CONSTRAINT FK_wti_product FOREIGN KEY (product_id) REFERENCES dbo.products(id)
      );`,

      `IF OBJECT_ID(N'dbo.stock_movements', N'U') IS NULL
      CREATE TABLE dbo.stock_movements (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        product_id NVARCHAR(64) NOT NULL,
        warehouse_id NVARCHAR(64) NULL,
        movement_type NVARCHAR(24) NOT NULL,
        quantity DECIMAL(19,4) NOT NULL,
        unit_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        source_document_type NVARCHAR(32) NOT NULL,
        source_document_id NVARCHAR(64) NOT NULL,
        reference_number NVARCHAR(64) NULL,
        description NVARCHAR(300) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_sm_product FOREIGN KEY (product_id) REFERENCES dbo.products(id),
        CONSTRAINT FK_sm_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_sm_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_stock_movements_source' AND object_id = OBJECT_ID(N'dbo.stock_movements'))
      CREATE INDEX IX_stock_movements_source ON dbo.stock_movements(source_document_type, source_document_id);`,

      `IF OBJECT_ID(N'dbo.treasury_transactions', N'U') IS NULL
      CREATE TABLE dbo.treasury_transactions (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        transaction_number NVARCHAR(64) NOT NULL,
        tx_type NVARCHAR(24) NOT NULL,
        tx_date DATE NOT NULL,
        amount DECIMAL(19,0) NOT NULL,
        contact_id NVARCHAR(64) NULL,
        financial_account_id NVARCHAR(64) NULL,
        invoice_id NVARCHAR(64) NULL,
        description NVARCHAR(400) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_treasury_tx_number UNIQUE (transaction_number),
        CONSTRAINT FK_tt_contact FOREIGN KEY (contact_id) REFERENCES dbo.contacts(id),
        CONSTRAINT FK_tt_account FOREIGN KEY (financial_account_id) REFERENCES dbo.financial_accounts(id),
        CONSTRAINT FK_tt_invoice FOREIGN KEY (invoice_id) REFERENCES dbo.invoices(id),
        CONSTRAINT FK_tt_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF OBJECT_ID(N'dbo.checks', N'U') IS NULL
      CREATE TABLE dbo.checks (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        check_number NVARCHAR(64) NOT NULL,
        check_type NVARCHAR(24) NOT NULL,
        amount DECIMAL(19,0) NOT NULL,
        issue_date DATE NULL,
        due_date DATE NOT NULL,
        contact_id NVARCHAR(64) NULL,
        bank_name NVARCHAR(120) NOT NULL DEFAULT N'',
        branch_name NVARCHAR(120) NULL,
        status NVARCHAR(24) NOT NULL,
        description NVARCHAR(400) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_checks_identity UNIQUE (check_type, check_number, bank_name),
        CONSTRAINT FK_checks_contact FOREIGN KEY (contact_id) REFERENCES dbo.contacts(id),
        CONSTRAINT FK_checks_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF OBJECT_ID(N'dbo.journal_vouchers', N'U') IS NULL
      CREATE TABLE dbo.journal_vouchers (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        voucher_number NVARCHAR(64) NOT NULL,
        voucher_date DATE NOT NULL,
        description NVARCHAR(500) NULL,
        total_debit DECIMAL(19,0) NOT NULL DEFAULT 0,
        total_credit DECIMAL(19,0) NOT NULL DEFAULT 0,
        source_document_type NVARCHAR(32) NULL,
        source_document_id NVARCHAR(64) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_journal_vouchers_number UNIQUE (voucher_number),
        CONSTRAINT CK_journal_balanced CHECK (total_debit = total_credit),
        CONSTRAINT FK_jv_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      `IF OBJECT_ID(N'dbo.journal_voucher_lines', N'U') IS NULL
      CREATE TABLE dbo.journal_voucher_lines (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        voucher_id NVARCHAR(64) NOT NULL,
        account_code NVARCHAR(40) NOT NULL,
        account_name NVARCHAR(160) NOT NULL,
        description NVARCHAR(400) NULL,
        debit DECIMAL(19,0) NOT NULL DEFAULT 0,
        credit DECIMAL(19,0) NOT NULL DEFAULT 0,
        CONSTRAINT FK_jvl_voucher FOREIGN KEY (voucher_id) REFERENCES dbo.journal_vouchers(id) ON DELETE CASCADE
      );`,
    ],
  },
  {
    version: 3,
    name: '003_client_server_and_sync_queue',
    description: 'ایجاد جداول ثبت و تأیید کلاینت‌ها، رهگیری یکتای عملیات صف آفلاین و گزارش حذف موارد ردشده',
    statements: [
      `IF OBJECT_ID(N'dbo.registered_clients', N'U') IS NULL
      CREATE TABLE dbo.registered_clients (
        client_id NVARCHAR(100) NOT NULL PRIMARY KEY,
        station_name NVARCHAR(160) NOT NULL,
        device_mode NVARCHAR(16) NOT NULL DEFAULT N'desktop',
        app_version NVARCHAR(40) NULL,
        ip_address NVARCHAR(64) NULL,
        user_agent NVARCHAR(256) NULL,
        approval_status NVARCHAR(24) NOT NULL DEFAULT N'pending',
        approved_by NVARCHAR(64) NULL,
        approved_at DATETIME2 NULL,
        rejection_reason NVARCHAR(300) NULL,
        last_seen_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT CK_reg_clients_device CHECK (device_mode IN (N'desktop', N'mobile')),
        CONSTRAINT CK_reg_clients_status CHECK (approval_status IN (N'pending', N'approved', N'rejected', N'blocked')),
        CONSTRAINT FK_reg_clients_approver FOREIGN KEY (approved_by) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_registered_clients_status' AND object_id = OBJECT_ID(N'dbo.registered_clients'))
      CREATE INDEX IX_registered_clients_status ON dbo.registered_clients(approval_status, last_seen_at DESC);`,

      `IF OBJECT_ID(N'dbo.sync_operations', N'U') IS NULL
      CREATE TABLE dbo.sync_operations (
        operation_id NVARCHAR(120) NOT NULL PRIMARY KEY,
        client_id NVARCHAR(100) NOT NULL,
        actor_user_id NVARCHAR(64) NULL,
        op_type NVARCHAR(40) NOT NULL,
        temp_number NVARCHAR(80) NULL,
        official_number NVARCHAR(80) NULL,
        entity_type NVARCHAR(40) NULL,
        entity_id NVARCHAR(80) NULL,
        status NVARCHAR(24) NOT NULL,
        rejection_reason NVARCHAR(500) NULL,
        committed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_sync_ops_status CHECK (status IN (N'committed', N'rejected')),
        CONSTRAINT FK_sync_ops_client FOREIGN KEY (client_id) REFERENCES dbo.registered_clients(client_id),
        CONSTRAINT FK_sync_ops_user FOREIGN KEY (actor_user_id) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_sync_operations_client' AND object_id = OBJECT_ID(N'dbo.sync_operations'))
      CREATE INDEX IX_sync_operations_client ON dbo.sync_operations(client_id, committed_at DESC);`,

      `IF OBJECT_ID(N'dbo.rejected_queue_deletions', N'U') IS NULL
      CREATE TABLE dbo.rejected_queue_deletions (
        id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        operation_id NVARCHAR(120) NOT NULL,
        client_id NVARCHAR(100) NOT NULL,
        temp_number NVARCHAR(80) NULL,
        op_type NVARCHAR(40) NOT NULL,
        rejection_reason NVARCHAR(500) NULL,
        deleted_by_user_id NVARCHAR(64) NOT NULL,
        deleted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_rqd_deleted_by FOREIGN KEY (deleted_by_user_id) REFERENCES dbo.users(id)
      );`,
    ],
  },
  {
    version: 4,
    name: '004_document_commit_receipts',
    description: 'ایجاد جدول رسید تراکنشی ثبت اسناد برای تأیید نهایی SQL و جلوگیری از ثبت تکراری و اتصال حواله انبار به سند مبدأ',
    statements: [
      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'source_document_type') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD source_document_type NVARCHAR(32) NULL;`,

      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'source_document_id') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD source_document_id NVARCHAR(64) NULL;`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_inventory_vouchers_source' AND object_id = OBJECT_ID(N'dbo.inventory_vouchers'))
      CREATE INDEX IX_inventory_vouchers_source ON dbo.inventory_vouchers(source_document_type, source_document_id);`,

      `IF OBJECT_ID(N'dbo.document_commit_receipts', N'U') IS NULL
      CREATE TABLE dbo.document_commit_receipts (
        operation_id NVARCHAR(120) NOT NULL PRIMARY KEY,
        doc_type NVARCHAR(32) NOT NULL,
        invoice_id NVARCHAR(64) NULL,
        invoice_number NVARCHAR(64) NULL,
        inventory_voucher_id NVARCHAR(64) NULL,
        inventory_voucher_number NVARCHAR(64) NULL,
        journal_voucher_id NVARCHAR(64) NULL,
        journal_voucher_number NVARCHAR(64) NULL,
        payment_tx_id NVARCHAR(64) NULL,
        payment_number NVARCHAR(64) NULL,
        total_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        paid_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        committed_by_user_id NVARCHAR(64) NOT NULL,
        committed_by_name NVARCHAR(160) NOT NULL,
        committed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_dcr_doc_type CHECK (doc_type IN (N'sale_invoice', N'purchase_invoice', N'inventory_voucher', N'journal_voucher')),
        CONSTRAINT FK_dcr_invoice FOREIGN KEY (invoice_id) REFERENCES dbo.invoices(id),
        CONSTRAINT FK_dcr_inv_voucher FOREIGN KEY (inventory_voucher_id) REFERENCES dbo.inventory_vouchers(id),
        CONSTRAINT FK_dcr_journal FOREIGN KEY (journal_voucher_id) REFERENCES dbo.journal_vouchers(id),
        CONSTRAINT FK_dcr_payment FOREIGN KEY (payment_tx_id) REFERENCES dbo.treasury_transactions(id),
        CONSTRAINT FK_dcr_user FOREIGN KEY (committed_by_user_id) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_dcr_committed_at' AND object_id = OBJECT_ID(N'dbo.document_commit_receipts'))
      CREATE INDEX IX_dcr_committed_at ON dbo.document_commit_receipts(committed_at DESC);`,
    ],
  },
  {
    version: 5,
    name: '005_unified_error_logs',
    description: 'ایجاد جدول ثبت یکپارچه خطاها با زمان، کاربر، کلاینت، شناسه سند و جزئیات فنی پاک‌سازی‌شده',
    statements: [
      `IF OBJECT_ID(N'dbo.error_logs', N'U') IS NULL
      CREATE TABLE dbo.error_logs (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        error_code NVARCHAR(40) NOT NULL,
        display_code NVARCHAR(24) NOT NULL,
        stage NVARCHAR(120) NOT NULL,
        cause NVARCHAR(500) NOT NULL,
        technical_detail NVARCHAR(1000) NULL,
        source NVARCHAR(24) NOT NULL DEFAULT N'server',
        user_id NVARCHAR(64) NULL,
        user_name NVARCHAR(160) NULL,
        client_id NVARCHAR(100) NULL,
        document_id NVARCHAR(120) NULL,
        operation_id NVARCHAR(120) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_error_logs_source CHECK (source IN (N'server', N'client')),
        CONSTRAINT FK_error_logs_user FOREIGN KEY (user_id) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_error_logs_created' AND object_id = OBJECT_ID(N'dbo.error_logs'))
      CREATE INDEX IX_error_logs_created ON dbo.error_logs(created_at DESC);`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_error_logs_code' AND object_id = OBJECT_ID(N'dbo.error_logs'))
      CREATE INDEX IX_error_logs_code ON dbo.error_logs(error_code, created_at DESC);`,
    ],
  },
  {
    version: 6,
    name: '006_enterprise_immutability_fiscal_audit',
    description: 'دوره‌های مالی، نرخ‌های مالیاتی تاریخ‌دار، ستون‌های چرخه عمر و تغییرناپذیری اسناد، زنجیره هش audit_logs و SQL Triggers ضدحذف/ضدویرایش و قفل دوره بسته',
    statements: [
      `IF OBJECT_ID(N'dbo.fiscal_periods', N'U') IS NULL
      CREATE TABLE dbo.fiscal_periods (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(32) NOT NULL,
        title NVARCHAR(120) NOT NULL,
        start_date DATE NOT NULL,
        end_date DATE NOT NULL,
        status NVARCHAR(24) NOT NULL DEFAULT N'open',
        closed_by NVARCHAR(64) NULL,
        closed_at DATETIME2 NULL,
        reopen_audit_id NVARCHAR(128) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_fiscal_periods_code UNIQUE (code),
        CONSTRAINT CK_fiscal_periods_dates CHECK (end_date >= start_date),
        CONSTRAINT CK_fiscal_periods_status CHECK (status IN (N'open', N'soft_closed', N'closed')),
        CONSTRAINT FK_fiscal_periods_closer FOREIGN KEY (closed_by) REFERENCES dbo.users(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_fiscal_periods_range' AND object_id = OBJECT_ID(N'dbo.fiscal_periods'))
      CREATE INDEX IX_fiscal_periods_range ON dbo.fiscal_periods(start_date, end_date, status);`,

      `IF OBJECT_ID(N'dbo.tax_rule_versions', N'U') IS NULL
      CREATE TABLE dbo.tax_rule_versions (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        rule_code NVARCHAR(48) NOT NULL,
        effective_from DATE NOT NULL,
        effective_to DATE NULL,
        vat_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
        verified_by_admin BIT NOT NULL DEFAULT 0,
        reference_note NVARCHAR(400) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT CK_tax_rule_vat CHECK (vat_percent >= 0 AND vat_percent <= 100),
        CONSTRAINT CK_tax_rule_dates CHECK (effective_to IS NULL OR effective_to >= effective_from),
        CONSTRAINT FK_tax_rule_user FOREIGN KEY (created_by) REFERENCES dbo.users(id)
      );`,

      // Document lifecycle columns on invoices
      `IF COL_LENGTH(N'dbo.invoices', N'document_status') IS NULL
      ALTER TABLE dbo.invoices ADD document_status NVARCHAR(24) NOT NULL CONSTRAINT DF_invoices_doc_status DEFAULT N'posted';`,
      `IF COL_LENGTH(N'dbo.invoices', N'reversal_of_id') IS NULL
      ALTER TABLE dbo.invoices ADD reversal_of_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'adjustment_of_id') IS NULL
      ALTER TABLE dbo.invoices ADD adjustment_of_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'fiscal_period_id') IS NULL
      ALTER TABLE dbo.invoices ADD fiscal_period_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'settings_snapshot_json') IS NULL
      ALTER TABLE dbo.invoices ADD settings_snapshot_json NVARCHAR(MAX) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'correlation_id') IS NULL
      ALTER TABLE dbo.invoices ADD correlation_id NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'client_id') IS NULL
      ALTER TABLE dbo.invoices ADD client_id NVARCHAR(100) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_invoices_doc_status')
      ALTER TABLE dbo.invoices ADD CONSTRAINT CK_invoices_doc_status CHECK (document_status IN (N'draft', N'posted', N'reversed', N'voided'));`,

      // Document lifecycle columns on journal_vouchers
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'document_status') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD document_status NVARCHAR(24) NOT NULL CONSTRAINT DF_jv_doc_status DEFAULT N'posted';`,
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'reversal_of_id') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD reversal_of_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'adjustment_of_id') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD adjustment_of_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'fiscal_period_id') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD fiscal_period_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'settings_snapshot_json') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD settings_snapshot_json NVARCHAR(MAX) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'correlation_id') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD correlation_id NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'client_id') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD client_id NVARCHAR(100) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_jv_doc_status')
      ALTER TABLE dbo.journal_vouchers ADD CONSTRAINT CK_jv_doc_status CHECK (document_status IN (N'draft', N'posted', N'reversed', N'voided'));`,

      // Document lifecycle columns on inventory_vouchers
      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'document_status') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD document_status NVARCHAR(24) NOT NULL CONSTRAINT DF_invv_doc_status DEFAULT N'posted';`,
      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'reversal_of_id') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD reversal_of_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'correlation_id') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD correlation_id NVARCHAR(120) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_invv_doc_status')
      ALTER TABLE dbo.inventory_vouchers ADD CONSTRAINT CK_invv_doc_status CHECK (document_status IN (N'draft', N'posted', N'reversed', N'voided'));`,

      // Upgrade audit_logs for before/after snapshots & tamper-evident hash chain
      `IF COL_LENGTH(N'dbo.audit_logs', N'company_id') IS NULL
      ALTER TABLE dbo.audit_logs ADD company_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'branch_id') IS NULL
      ALTER TABLE dbo.audit_logs ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'client_id') IS NULL
      ALTER TABLE dbo.audit_logs ADD client_id NVARCHAR(100) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'correlation_id') IS NULL
      ALTER TABLE dbo.audit_logs ADD correlation_id NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'before_json') IS NULL
      ALTER TABLE dbo.audit_logs ADD before_json NVARCHAR(MAX) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'after_json') IS NULL
      ALTER TABLE dbo.audit_logs ADD after_json NVARCHAR(MAX) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'prev_hash') IS NULL
      ALTER TABLE dbo.audit_logs ADD prev_hash CHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.audit_logs', N'entry_hash') IS NULL
      ALTER TABLE dbo.audit_logs ADD entry_hash CHAR(64) NULL;`,

      // SQL Trigger: audit_logs strictly append-only (no UPDATE or DELETE)
      `IF OBJECT_ID(N'dbo.TR_audit_logs_immutable', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_audit_logs_immutable ON dbo.audit_logs
      INSTEAD OF UPDATE, DELETE AS
      BEGIN
        SET NOCOUNT ON;
        THROW 51001, N''ویرایش یا حذف گزارش ممیزی (audit_logs) ممنوع است.'', 1;
      END;');`,

      // SQL Trigger: stock_movements strictly append-only (no UPDATE or DELETE)
      `IF OBJECT_ID(N'dbo.TR_stock_movements_immutable', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_stock_movements_immutable ON dbo.stock_movements
      INSTEAD OF UPDATE, DELETE AS
      BEGIN
        SET NOCOUNT ON;
        THROW 51002, N''ویرایش یا حذف گردش انبار (stock_movements) ممنوع است؛ فقط سند اصلاحی مجاز است.'', 1;
      END;');`,

      // SQL Trigger: block physical delete of non-draft invoices
      `IF OBJECT_ID(N'dbo.TR_invoices_no_delete', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_invoices_no_delete ON dbo.invoices
      AFTER DELETE AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (SELECT 1 FROM deleted WHERE document_status <> N''draft'')
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51003, N''حذف فیزیکی فاکتور قطعی یا ابطال‌شده ممنوع است.'', 1;
        END
      END;');`,

      // SQL Trigger: block renumbering or direct monetary mutation on posted invoices
      `IF OBJECT_ID(N'dbo.TR_invoices_immutable', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_invoices_immutable ON dbo.invoices
      AFTER UPDATE AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1
          FROM deleted d
          INNER JOIN inserted i ON i.id = d.id
          WHERE d.document_status <> N''draft''
            AND (
              i.invoice_number <> d.invoice_number
              OR i.invoice_date <> d.invoice_date
              OR i.subtotal <> d.subtotal
              OR i.discount <> d.discount
              OR i.tax_amount <> d.tax_amount
              OR i.total_amount <> d.total_amount
              OR i.document_status = N''draft''
            )
        )
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51004, N''ویرایش مستقیم یا تغییر شماره فاکتور قطعی ممنوع است؛ از سند اصلاحی یا معکوس استفاده کنید.'', 1;
        END
      END;');`,

      // SQL Trigger: block physical delete of non-draft journal_vouchers
      `IF OBJECT_ID(N'dbo.TR_journal_vouchers_no_delete', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_journal_vouchers_no_delete ON dbo.journal_vouchers
      AFTER DELETE AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (SELECT 1 FROM deleted WHERE document_status <> N''draft'')
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51005, N''حذف فیزیکی سند حسابداری قطعی ممنوع است.'', 1;
        END
      END;');`,

      // SQL Trigger: block renumbering or amount mutation on posted journal_vouchers
      `IF OBJECT_ID(N'dbo.TR_journal_vouchers_immutable', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_journal_vouchers_immutable ON dbo.journal_vouchers
      AFTER UPDATE AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1
          FROM deleted d
          INNER JOIN inserted i ON i.id = d.id
          WHERE d.document_status <> N''draft''
            AND (
              i.voucher_number <> d.voucher_number
              OR i.voucher_date <> d.voucher_date
              OR i.total_debit <> d.total_debit
              OR i.total_credit <> d.total_credit
              OR i.document_status = N''draft''
            )
        )
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51006, N''ویرایش مستقیم یا تغییر شماره سند حسابداری قطعی ممنوع است؛ فقط سند معکوس یا اصلاحی مجاز است.'', 1;
        END
      END;');`,

      // SQL Trigger: block physical delete of non-draft inventory_vouchers
      `IF OBJECT_ID(N'dbo.TR_inventory_vouchers_no_delete', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_inventory_vouchers_no_delete ON dbo.inventory_vouchers
      AFTER DELETE AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (SELECT 1 FROM deleted WHERE document_status <> N''draft'')
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51007, N''حذف فیزیکی حواله یا رسید انبار قطعی ممنوع است.'', 1;
        END
      END;');`,

      // SQL Trigger: block posting journal_vouchers into a closed fiscal period
      `IF OBJECT_ID(N'dbo.TR_journal_vouchers_period_lock', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_journal_vouchers_period_lock ON dbo.journal_vouchers
      AFTER INSERT AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1
          FROM inserted i
          INNER JOIN dbo.fiscal_periods fp
            ON (i.fiscal_period_id = fp.id OR (i.voucher_date BETWEEN fp.start_date AND fp.end_date))
          WHERE fp.status = N''closed''
        )
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51008, N''دوره مالی به‌صورت قطعی بسته شده و ثبت سند در آن مجاز نیست.'', 1;
        END
      END;');`,

      // SQL Trigger: block posting invoices into a closed fiscal period
      `IF OBJECT_ID(N'dbo.TR_invoices_period_lock', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_invoices_period_lock ON dbo.invoices
      AFTER INSERT AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1
          FROM inserted i
          INNER JOIN dbo.fiscal_periods fp
            ON (i.fiscal_period_id = fp.id OR (i.invoice_date BETWEEN fp.start_date AND fp.end_date))
          WHERE fp.status = N''closed''
        )
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51009, N''دوره مالی به‌صورت قطعی بسته شده و ثبت فاکتور در آن مجاز نیست.'', 1;
        END
      END;');`,
    ],
  },
  {
    version: 7,
    name: '007_audit_deletions_returns_and_reports',
    description:
      'افزودن جداول کنترل‌شده حذف دو‌مرحله‌ای، مانیتورینگ کاربران قبل/بعد، برگشت از فاکتورها و قالب‌های گزارش‌ساز سفارشی',
    statements: [
      `IF OBJECT_ID(N'dbo.pending_deletions', N'U') IS NULL
      CREATE TABLE dbo.pending_deletions (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        entity_type NVARCHAR(40) NOT NULL,
        entity_id NVARCHAR(64) NOT NULL,
        entity_label NVARCHAR(260) NOT NULL,
        reason NVARCHAR(500) NULL,
        status NVARCHAR(24) NOT NULL DEFAULT N'pending_approval',
        requested_by_user_id NVARCHAR(64) NULL,
        requested_by_name NVARCHAR(160) NOT NULL,
        requested_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        reviewed_by_user_id NVARCHAR(64) NULL,
        reviewed_by_name NVARCHAR(160) NULL,
        reviewed_at DATETIME2 NULL,
        review_note NVARCHAR(500) NULL,
        snapshot_json NVARCHAR(MAX) NULL,
        rv ROWVERSION NOT NULL,
        CONSTRAINT CK_pending_deletions_status CHECK (status IN (N'pending_approval', N'approved_deleted', N'rejected'))
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_pending_deletions_status' AND object_id = OBJECT_ID(N'dbo.pending_deletions'))
      CREATE INDEX IX_pending_deletions_status ON dbo.pending_deletions(status, entity_type, entity_id);`,

      `IF OBJECT_ID(N'dbo.user_activity_logs', N'U') IS NULL
      CREATE TABLE dbo.user_activity_logs (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        user_id NVARCHAR(64) NULL,
        user_name NVARCHAR(160) NOT NULL,
        module NVARCHAR(64) NOT NULL,
        action NVARCHAR(64) NOT NULL,
        entity_type NVARCHAR(64) NULL,
        entity_id NVARCHAR(64) NULL,
        summary NVARCHAR(500) NOT NULL,
        before_json NVARCHAR(MAX) NULL,
        after_json NVARCHAR(MAX) NULL,
        is_sensitive BIT NOT NULL DEFAULT 0,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_user_activity_logs_created' AND object_id = OBJECT_ID(N'dbo.user_activity_logs'))
      CREATE INDEX IX_user_activity_logs_created ON dbo.user_activity_logs(created_at DESC, user_id);`,

      `IF OBJECT_ID(N'dbo.invoice_returns', N'U') IS NULL
      CREATE TABLE dbo.invoice_returns (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        return_number NVARCHAR(48) NOT NULL,
        return_type NVARCHAR(24) NOT NULL,
        original_invoice_id NVARCHAR(64) NOT NULL,
        original_invoice_number NVARCHAR(48) NOT NULL,
        return_date DATE NOT NULL,
        contact_id NVARCHAR(64) NULL,
        contact_name NVARCHAR(200) NOT NULL,
        total_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        tax_amount DECIMAL(19,0) NOT NULL DEFAULT 0,
        reason NVARCHAR(500) NULL,
        items_json NVARCHAR(MAX) NOT NULL,
        journal_voucher_id NVARCHAR(64) NULL,
        inventory_voucher_id NVARCHAR(64) NULL,
        created_by NVARCHAR(160) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_invoice_returns_number UNIQUE (return_number),
        CONSTRAINT CK_invoice_returns_type CHECK (return_type IN (N'sale_return', N'purchase_return'))
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_invoice_returns_orig' AND object_id = OBJECT_ID(N'dbo.invoice_returns'))
      CREATE INDEX IX_invoice_returns_orig ON dbo.invoice_returns(original_invoice_id, return_date DESC);`,

      `IF OBJECT_ID(N'dbo.report_templates', N'U') IS NULL
      CREATE TABLE dbo.report_templates (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        title NVARCHAR(200) NOT NULL,
        description NVARCHAR(500) NULL,
        data_source NVARCHAR(64) NOT NULL,
        config_json NVARCHAR(MAX) NOT NULL,
        owner_user_id NVARCHAR(64) NULL,
        owner_name NVARCHAR(160) NULL,
        is_shared BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_report_templates_source' AND object_id = OBJECT_ID(N'dbo.report_templates'))
      CREATE INDEX IX_report_templates_source ON dbo.report_templates(data_source, is_shared);`,
    ],
  },
  {
    version: 8,
    name: '008_audit_gaps_reporting_schema',
    description:
      'تکمیل جداول و ستون‌های رابطه‌ای گزارش‌گیری (کدینگ حساب‌ها، گروه کالا، لوکیشن انبار، اقلام برگشتی، جزئیات چک دیجیتال/صیاد و خزانه‌داری، شیفت صندوقدار، انبارگردانی، لاگ فاکتور، تولید و قفل دوره مالی انبار و خزانه)',
    statements: [
      // 1. Relational Chart of Accounts (group / general / subsidiary / detail1..3)
      `IF OBJECT_ID(N'dbo.accounts', N'U') IS NULL
      CREATE TABLE dbo.accounts (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(40) NOT NULL,
        name NVARCHAR(200) NOT NULL,
        level NVARCHAR(24) NOT NULL,
        category NVARCHAR(24) NOT NULL,
        nature NVARCHAR(16) NOT NULL DEFAULT N'both',
        parent_id NVARCHAR(64) NULL,
        is_system BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        description NVARCHAR(500) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_accounts_code UNIQUE (code),
        CONSTRAINT CK_accounts_level CHECK (level IN (N'group', N'general', N'subsidiary', N'detail1', N'detail2', N'detail3')),
        CONSTRAINT CK_accounts_category CHECK (category IN (N'asset', N'liability', N'equity', N'revenue', N'expense')),
        CONSTRAINT CK_accounts_nature CHECK (nature IN (N'debit', N'credit', N'both')),
        CONSTRAINT FK_accounts_parent FOREIGN KEY (parent_id) REFERENCES dbo.accounts(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_accounts_parent_level' AND object_id = OBJECT_ID(N'dbo.accounts'))
      CREATE INDEX IX_accounts_parent_level ON dbo.accounts(parent_id, level, category);`,

      // 2. Relational Product Categories
      `IF OBJECT_ID(N'dbo.product_categories', N'U') IS NULL
      CREATE TABLE dbo.product_categories (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(48) NOT NULL,
        name NVARCHAR(160) NOT NULL,
        parent_id NVARCHAR(64) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_product_categories_code UNIQUE (code),
        CONSTRAINT FK_product_categories_parent FOREIGN KEY (parent_id) REFERENCES dbo.product_categories(id)
      );`,

      `IF COL_LENGTH(N'dbo.products', N'category_id') IS NULL
      ALTER TABLE dbo.products ADD category_id NVARCHAR(64) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_products_category')
      ALTER TABLE dbo.products ADD CONSTRAINT FK_products_category FOREIGN KEY (category_id) REFERENCES dbo.product_categories(id);`,

      // 3. Warehouse locations & per-warehouse valuation method
      `IF COL_LENGTH(N'dbo.warehouses', N'valuation_method') IS NULL
      ALTER TABLE dbo.warehouses ADD valuation_method NVARCHAR(32) NULL;`,

      `IF OBJECT_ID(N'dbo.warehouse_locations', N'U') IS NULL
      CREATE TABLE dbo.warehouse_locations (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        warehouse_id NVARCHAR(64) NOT NULL,
        code NVARCHAR(48) NOT NULL,
        name NVARCHAR(160) NOT NULL,
        location_type NVARCHAR(32) NOT NULL DEFAULT N'storage',
        is_active BIT NOT NULL DEFAULT 1,
        notes NVARCHAR(400) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_warehouse_locations_code UNIQUE (warehouse_id, code),
        CONSTRAINT FK_warehouse_locations_wh FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id)
      );`,

      // 4. Branches & Contacts analytical fields
      `IF COL_LENGTH(N'dbo.branches', N'manager_name') IS NULL
      ALTER TABLE dbo.branches ADD manager_name NVARCHAR(160) NULL;`,

      `IF COL_LENGTH(N'dbo.contacts', N'detail_account_code') IS NULL
      ALTER TABLE dbo.contacts ADD detail_account_code NVARCHAR(40) NULL;`,
      `IF COL_LENGTH(N'dbo.contacts', N'customer_tier') IS NULL
      ALTER TABLE dbo.contacts ADD customer_tier NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.contacts', N'notes') IS NULL
      ALTER TABLE dbo.contacts ADD notes NVARCHAR(500) NULL;`,

      // 5. Financial Accounts (card, terminal, branch, GL account link)
      `IF COL_LENGTH(N'dbo.financial_accounts', N'card_number') IS NULL
      ALTER TABLE dbo.financial_accounts ADD card_number NVARCHAR(32) NULL;`,
      `IF COL_LENGTH(N'dbo.financial_accounts', N'terminal_id') IS NULL
      ALTER TABLE dbo.financial_accounts ADD terminal_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.financial_accounts', N'branch_id') IS NULL
      ALTER TABLE dbo.financial_accounts ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.financial_accounts', N'account_code') IS NULL
      ALTER TABLE dbo.financial_accounts ADD account_code NVARCHAR(40) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_financial_accounts_branch')
      ALTER TABLE dbo.financial_accounts ADD CONSTRAINT FK_financial_accounts_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id);`,

      // 6. Invoices analytical fields
      `IF COL_LENGTH(N'dbo.invoices', N'payment_method') IS NULL
      ALTER TABLE dbo.invoices ADD payment_method NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'financial_account_id') IS NULL
      ALTER TABLE dbo.invoices ADD financial_account_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'cashier_id') IS NULL
      ALTER TABLE dbo.invoices ADD cashier_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'screen_mode') IS NULL
      ALTER TABLE dbo.invoices ADD screen_mode NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.invoices', N'table_number') IS NULL
      ALTER TABLE dbo.invoices ADD table_number INT NULL;`,

      // 7. Normalized Invoice Return items & analytical header fields
      `IF COL_LENGTH(N'dbo.invoice_returns', N'branch_id') IS NULL
      ALTER TABLE dbo.invoice_returns ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoice_returns', N'fiscal_period_id') IS NULL
      ALTER TABLE dbo.invoice_returns ADD fiscal_period_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoice_returns', N'settlement_mode') IS NULL
      ALTER TABLE dbo.invoice_returns ADD settlement_mode NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.invoice_returns', N'refund_method') IS NULL
      ALTER TABLE dbo.invoice_returns ADD refund_method NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.invoice_returns', N'financial_account_id') IS NULL
      ALTER TABLE dbo.invoice_returns ADD financial_account_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.invoice_returns', N'refund_transaction_id') IS NULL
      ALTER TABLE dbo.invoice_returns ADD refund_transaction_id NVARCHAR(64) NULL;`,

      `IF OBJECT_ID(N'dbo.invoice_return_items', N'U') IS NULL
      CREATE TABLE dbo.invoice_return_items (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        return_id NVARCHAR(64) NOT NULL,
        product_id NVARCHAR(64) NOT NULL,
        warehouse_id NVARCHAR(64) NULL,
        quantity DECIMAL(19,4) NOT NULL,
        unit_price DECIMAL(19,0) NOT NULL,
        line_discount DECIMAL(19,0) NOT NULL DEFAULT 0,
        line_total DECIMAL(19,0) NOT NULL,
        CONSTRAINT FK_iri_return FOREIGN KEY (return_id) REFERENCES dbo.invoice_returns(id) ON DELETE CASCADE,
        CONSTRAINT FK_iri_product FOREIGN KEY (product_id) REFERENCES dbo.products(id),
        CONSTRAINT FK_iri_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_iri_return' AND object_id = OBJECT_ID(N'dbo.invoice_return_items'))
      CREATE INDEX IX_iri_return ON dbo.invoice_return_items(return_id);`,

      // 8. Treasury Transactions completeness
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'payment_method') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD payment_method NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'reference_number') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD reference_number NVARCHAR(80) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'bank_name') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD bank_name NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'branch_name') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD branch_name NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'sayad_id') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD sayad_id NVARCHAR(32) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'linked_check_id') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD linked_check_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'journal_voucher_id') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD journal_voucher_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'branch_id') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'fiscal_period_id') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD fiscal_period_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.treasury_transactions', N'cashier_id') IS NULL
      ALTER TABLE dbo.treasury_transactions ADD cashier_id NVARCHAR(64) NULL;`,

      // 9. Checks completeness (paper & digital Sayad)
      `IF COL_LENGTH(N'dbo.checks', N'sayad_id') IS NULL
      ALTER TABLE dbo.checks ADD sayad_id NVARCHAR(32) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'check_format') IS NULL
      ALTER TABLE dbo.checks ADD check_format NVARCHAR(16) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_checks_format')
      ALTER TABLE dbo.checks ADD CONSTRAINT CK_checks_format CHECK (check_format IS NULL OR check_format IN (N'paper', N'digital'));`,
      `IF COL_LENGTH(N'dbo.checks', N'digital_auth_code') IS NULL
      ALTER TABLE dbo.checks ADD digital_auth_code NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'account_number') IS NULL
      ALTER TABLE dbo.checks ADD account_number NVARCHAR(80) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'endorsed_to') IS NULL
      ALTER TABLE dbo.checks ADD endorsed_to NVARCHAR(200) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'financial_account_id') IS NULL
      ALTER TABLE dbo.checks ADD financial_account_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'linked_transaction_id') IS NULL
      ALTER TABLE dbo.checks ADD linked_transaction_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'linked_invoice_id') IS NULL
      ALTER TABLE dbo.checks ADD linked_invoice_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'journal_voucher_id') IS NULL
      ALTER TABLE dbo.checks ADD journal_voucher_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'branch_id') IS NULL
      ALTER TABLE dbo.checks ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'fiscal_period_id') IS NULL
      ALTER TABLE dbo.checks ADD fiscal_period_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'is_opening') IS NULL
      ALTER TABLE dbo.checks ADD is_opening BIT NOT NULL CONSTRAINT DF_checks_is_opening DEFAULT 0;`,
      `IF COL_LENGTH(N'dbo.checks', N'approval_status') IS NULL
      ALTER TABLE dbo.checks ADD approval_status NVARCHAR(24) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'approved_by') IS NULL
      ALTER TABLE dbo.checks ADD approved_by NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.checks', N'approved_at') IS NULL
      ALTER TABLE dbo.checks ADD approved_at DATETIME2 NULL;`,

      // 10. Journal Vouchers / Lines / Inventory Vouchers analytical dimensions
      `IF COL_LENGTH(N'dbo.journal_vouchers', N'branch_id') IS NULL
      ALTER TABLE dbo.journal_vouchers ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_voucher_lines', N'account_id') IS NULL
      ALTER TABLE dbo.journal_voucher_lines ADD account_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_voucher_lines', N'contact_id') IS NULL
      ALTER TABLE dbo.journal_voucher_lines ADD contact_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_voucher_lines', N'branch_id') IS NULL
      ALTER TABLE dbo.journal_voucher_lines ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.journal_voucher_lines', N'warehouse_id') IS NULL
      ALTER TABLE dbo.journal_voucher_lines ADD warehouse_id NVARCHAR(64) NULL;`,
      `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_jvl_account')
      ALTER TABLE dbo.journal_voucher_lines ADD CONSTRAINT FK_jvl_account FOREIGN KEY (account_id) REFERENCES dbo.accounts(id);`,
      `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_jvl_contact')
      ALTER TABLE dbo.journal_voucher_lines ADD CONSTRAINT FK_jvl_contact FOREIGN KEY (contact_id) REFERENCES dbo.contacts(id);`,
      `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_jvl_branch')
      ALTER TABLE dbo.journal_voucher_lines ADD CONSTRAINT FK_jvl_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id);`,
      `IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_jvl_warehouse')
      ALTER TABLE dbo.journal_voucher_lines ADD CONSTRAINT FK_jvl_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id);`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_jvl_account_code' AND object_id = OBJECT_ID(N'dbo.journal_voucher_lines'))
      CREATE INDEX IX_jvl_account_code ON dbo.journal_voucher_lines(account_code, voucher_id);`,

      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'branch_id') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD branch_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.inventory_vouchers', N'fiscal_period_id') IS NULL
      ALTER TABLE dbo.inventory_vouchers ADD fiscal_period_id NVARCHAR(64) NULL;`,

      // 11. Operational relational tables for full reporting coverage
      `IF OBJECT_ID(N'dbo.cashier_shifts', N'U') IS NULL
      CREATE TABLE dbo.cashier_shifts (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        shift_number NVARCHAR(48) NOT NULL,
        cashier_id NVARCHAR(64) NULL,
        cashier_name NVARCHAR(160) NOT NULL,
        register_account_id NVARCHAR(64) NULL,
        shift_date DATE NOT NULL,
        opened_at DATETIME2 NOT NULL,
        closed_at DATETIME2 NULL,
        status NVARCHAR(24) NOT NULL DEFAULT N'open',
        opening_float DECIMAL(19,0) NOT NULL DEFAULT 0,
        expected_cash DECIMAL(19,0) NOT NULL DEFAULT 0,
        counted_cash DECIMAL(19,0) NULL,
        total_sales DECIMAL(19,0) NOT NULL DEFAULT 0,
        invoice_count INT NOT NULL DEFAULT 0,
        total_difference DECIMAL(19,0) NULL,
        approved_by_admin BIT NOT NULL DEFAULT 0,
        notes NVARCHAR(500) NULL,
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_cashier_shifts_number UNIQUE (shift_number),
        CONSTRAINT CK_cashier_shifts_status CHECK (status IN (N'open', N'closed')),
        CONSTRAINT FK_cs_cashier FOREIGN KEY (cashier_id) REFERENCES dbo.users(id),
        CONSTRAINT FK_cs_register FOREIGN KEY (register_account_id) REFERENCES dbo.financial_accounts(id)
      );`,

      `IF OBJECT_ID(N'dbo.stocktaking_sessions', N'U') IS NULL
      CREATE TABLE dbo.stocktaking_sessions (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        session_number NVARCHAR(48) NOT NULL,
        title NVARCHAR(220) NOT NULL,
        session_date DATE NOT NULL,
        branch_id NVARCHAR(64) NULL,
        warehouse_id NVARCHAR(64) NOT NULL,
        valuation_method NVARCHAR(32) NULL,
        status NVARCHAR(24) NOT NULL DEFAULT N'draft',
        surplus_qty_total DECIMAL(19,4) NOT NULL DEFAULT 0,
        shortage_qty_total DECIMAL(19,4) NOT NULL DEFAULT 0,
        surplus_value_total DECIMAL(19,0) NOT NULL DEFAULT 0,
        shortage_value_total DECIMAL(19,0) NOT NULL DEFAULT 0,
        journal_voucher_id NVARCHAR(64) NULL,
        notes NVARCHAR(500) NULL,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        reconciled_at DATETIME2 NULL,
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_stocktaking_sessions_number UNIQUE (session_number),
        CONSTRAINT CK_stocktaking_status CHECK (status IN (N'draft', N'counting', N'reconciled', N'closed')),
        CONSTRAINT FK_ss_warehouse FOREIGN KEY (warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_ss_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id)
      );`,

      `IF OBJECT_ID(N'dbo.stocktaking_lines', N'U') IS NULL
      CREATE TABLE dbo.stocktaking_lines (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        session_id NVARCHAR(64) NOT NULL,
        product_id NVARCHAR(64) NOT NULL,
        tag_number NVARCHAR(48) NULL,
        system_qty DECIMAL(19,4) NOT NULL DEFAULT 0,
        counted_qty DECIMAL(19,4) NULL,
        variance_qty DECIMAL(19,4) NOT NULL DEFAULT 0,
        unit_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        variance_value DECIMAL(19,0) NOT NULL DEFAULT 0,
        note NVARCHAR(300) NULL,
        CONSTRAINT FK_sl_session FOREIGN KEY (session_id) REFERENCES dbo.stocktaking_sessions(id) ON DELETE CASCADE,
        CONSTRAINT FK_sl_product FOREIGN KEY (product_id) REFERENCES dbo.products(id)
      );`,

      `IF OBJECT_ID(N'dbo.invoice_audit_logs', N'U') IS NULL
      CREATE TABLE dbo.invoice_audit_logs (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        invoice_id NVARCHAR(64) NOT NULL,
        invoice_number NVARCHAR(64) NOT NULL,
        invoice_type NVARCHAR(16) NOT NULL,
        action NVARCHAR(24) NOT NULL,
        changed_by NVARCHAR(160) NOT NULL,
        client_id NVARCHAR(100) NULL,
        station_name NVARCHAR(160) NULL,
        summary NVARCHAR(500) NOT NULL,
        diffs_json NVARCHAR(MAX) NULL,
        changed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_invoice_audit_logs_inv' AND object_id = OBJECT_ID(N'dbo.invoice_audit_logs'))
      CREATE INDEX IX_invoice_audit_logs_inv ON dbo.invoice_audit_logs(invoice_id, changed_at DESC);`,

      `IF OBJECT_ID(N'dbo.production_boms', N'U') IS NULL
      CREATE TABLE dbo.production_boms (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(48) NOT NULL,
        name NVARCHAR(200) NOT NULL,
        output_product_id NVARCHAR(64) NOT NULL,
        output_qty DECIMAL(19,4) NOT NULL DEFAULT 1,
        labor_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        overhead_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        materials_json NVARCHAR(MAX) NOT NULL,
        notes NVARCHAR(500) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_production_boms_code UNIQUE (code),
        CONSTRAINT FK_pbom_output_product FOREIGN KEY (output_product_id) REFERENCES dbo.products(id)
      );`,

      `IF OBJECT_ID(N'dbo.production_orders', N'U') IS NULL
      CREATE TABLE dbo.production_orders (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        order_number NVARCHAR(48) NOT NULL,
        order_date DATE NOT NULL,
        bom_id NVARCHAR(64) NOT NULL,
        output_product_id NVARCHAR(64) NOT NULL,
        planned_qty DECIMAL(19,4) NOT NULL,
        actual_qty DECIMAL(19,4) NOT NULL DEFAULT 0,
        waste_qty DECIMAL(19,4) NOT NULL DEFAULT 0,
        raw_warehouse_id NVARCHAR(64) NOT NULL,
        finished_warehouse_id NVARCHAR(64) NOT NULL,
        status NVARCHAR(24) NOT NULL DEFAULT N'planned',
        material_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        labor_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        overhead_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        total_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        unit_cost DECIMAL(19,0) NOT NULL DEFAULT 0,
        journal_voucher_id NVARCHAR(64) NULL,
        notes NVARCHAR(500) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        completed_at DATETIME2 NULL,
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_production_orders_number UNIQUE (order_number),
        CONSTRAINT CK_production_orders_status CHECK (status IN (N'planned', N'in_progress', N'completed', N'cancelled')),
        CONSTRAINT FK_po_bom FOREIGN KEY (bom_id) REFERENCES dbo.production_boms(id),
        CONSTRAINT FK_po_output_product FOREIGN KEY (output_product_id) REFERENCES dbo.products(id),
        CONSTRAINT FK_po_raw_wh FOREIGN KEY (raw_warehouse_id) REFERENCES dbo.warehouses(id),
        CONSTRAINT FK_po_fin_wh FOREIGN KEY (finished_warehouse_id) REFERENCES dbo.warehouses(id)
      );`,

      // 12. Period-lock triggers for inventory_vouchers & treasury_transactions
      `IF OBJECT_ID(N'dbo.TR_inventory_vouchers_period_lock', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_inventory_vouchers_period_lock ON dbo.inventory_vouchers
      AFTER INSERT AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1
          FROM inserted i
          INNER JOIN dbo.fiscal_periods fp
            ON (i.fiscal_period_id = fp.id OR (i.voucher_date BETWEEN fp.start_date AND fp.end_date))
          WHERE fp.status = N''closed''
        )
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51010, N''دوره مالی به‌صورت قطعی بسته شده و ثبت سند انبار در آن مجاز نیست.'', 1;
        END
      END;');`,

      `IF OBJECT_ID(N'dbo.TR_treasury_transactions_period_lock', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_treasury_transactions_period_lock ON dbo.treasury_transactions
      AFTER INSERT AS
      BEGIN
        SET NOCOUNT ON;
        IF EXISTS (
          SELECT 1
          FROM inserted i
          INNER JOIN dbo.fiscal_periods fp
            ON (i.fiscal_period_id = fp.id OR (i.tx_date BETWEEN fp.start_date AND fp.end_date))
          WHERE fp.status = N''closed''
        )
        BEGIN
          ROLLBACK TRANSACTION;
          THROW 51011, N''دوره مالی به‌صورت قطعی بسته شده و ثبت تراکنش خزانه‌داری در آن مجاز نیست.'', 1;
        END
      END;');`,
    ],
  },
  {
    version: 9,
    name: '009_accounting_source_references',
    description:
      'ایجاد جدول کنترل اتصال ماژول‌های عملیاتی به موتور حسابداری مرکزی (AccountingSourceReferences) با رهگیری وضعیت ثبت، نسخه قانون، تعداد تلاش مجدد و متن خطا',
    statements: [
      `IF OBJECT_ID(N'dbo.AccountingSourceReferences', N'U') IS NULL
      CREATE TABLE dbo.AccountingSourceReferences (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        SourceModule NVARCHAR(40) NOT NULL,
        SourceDocumentID NVARCHAR(64) NOT NULL,
        AccountingDocumentID NVARCHAR(64) NULL,
        CompanyID NVARCHAR(64) NULL,
        BranchID NVARCHAR(64) NULL,
        PostingStatus NVARCHAR(24) NOT NULL DEFAULT N'unposted',
        PostingDate DATE NULL,
        RuleVersion NVARCHAR(32) NOT NULL DEFAULT N'2027.01-v1',
        RetryCount INT NOT NULL DEFAULT 0,
        ErrorMessage NVARCHAR(1000) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_AccountingSourceRef UNIQUE (SourceModule, SourceDocumentID, RuleVersion),
        CONSTRAINT CK_AccountingSourceRef_Module CHECK (SourceModule IN (N'purchases', N'sales', N'receipts', N'payments', N'contacts', N'inventory')),
        CONSTRAINT CK_AccountingSourceRef_Status CHECK (PostingStatus IN (N'unposted', N'pending_posting', N'posted', N'failed', N'reversed')),
        CONSTRAINT CK_AccountingSourceRef_Retry CHECK (RetryCount >= 0),
        CONSTRAINT FK_AccountingSourceRef_Voucher FOREIGN KEY (AccountingDocumentID) REFERENCES dbo.journal_vouchers(id)
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AccountingSourceRef_Status' AND object_id = OBJECT_ID(N'dbo.AccountingSourceReferences'))
      CREATE INDEX IX_AccountingSourceRef_Status ON dbo.AccountingSourceReferences(PostingStatus, SourceModule, updated_at DESC);`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AccountingSourceRef_Voucher' AND object_id = OBJECT_ID(N'dbo.AccountingSourceReferences'))
      CREATE INDEX IX_AccountingSourceRef_Voucher ON dbo.AccountingSourceReferences(AccountingDocumentID) WHERE AccountingDocumentID IS NOT NULL;`,
    ],
  },
  {
    version: 10,
    name: '010_accounting_configuration_panel',
    description:
      'ایجاد جداول مدیریت پیکربندی موتور حسابداری: تنظیمات عمومی، الگوهای عملیات چندردیفی و تاریخچه نسخه‌ها',
    statements: [
      `IF OBJECT_ID(N'dbo.accounting_engine_config', N'U') IS NULL
      CREATE TABLE dbo.accounting_engine_config (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        company_id NVARCHAR(64) NOT NULL DEFAULT N'default',
        branch_id NVARCHAR(64) NOT NULL DEFAULT N'default',
        inventory_method NVARCHAR(16) NOT NULL DEFAULT N'perpetual',
        costing_method NVARCHAR(24) NOT NULL DEFAULT N'weighted_avg',
        default_accounts_json NVARCHAR(MAX) NOT NULL,
        auto_post_policy_json NVARCHAR(MAX) NOT NULL,
        approval_level NVARCHAR(24) NOT NULL DEFAULT N'manager',
        version_number INT NOT NULL DEFAULT 1,
        change_reason NVARCHAR(500) NULL,
        effective_date DATE NULL,
        updated_by NVARCHAR(120) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_accounting_engine_config_scope UNIQUE (company_id, branch_id),
        CONSTRAINT CK_aec_inventory_method CHECK (inventory_method IN (N'perpetual', N'periodic')),
        CONSTRAINT CK_aec_costing_method CHECK (costing_method IN (N'fifo', N'weighted_avg', N'moving_avg', N'specific_id', N'standard')),
        CONSTRAINT CK_aec_approval_level CHECK (approval_level IN (N'none', N'accountant', N'manager', N'dual'))
      );`,

      `IF OBJECT_ID(N'dbo.accounting_operation_rules', N'U') IS NULL
      CREATE TABLE dbo.accounting_operation_rules (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        operation_code NVARCHAR(64) NOT NULL,
        title NVARCHAR(160) NOT NULL,
        module NVARCHAR(32) NOT NULL,
        inventory_method NVARCHAR(16) NOT NULL DEFAULT N'perpetual',
        status NVARCHAR(16) NOT NULL DEFAULT N'active',
        approval_level NVARCHAR(24) NOT NULL DEFAULT N'accountant',
        version_number INT NOT NULL DEFAULT 1,
        previous_version INT NULL,
        change_reason NVARCHAR(500) NULL,
        effective_date DATE NULL,
        created_by NVARCHAR(120) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_aor_code_method UNIQUE (operation_code, inventory_method),
        CONSTRAINT CK_aor_module CHECK (module IN (N'purchases', N'sales', N'receipts', N'payments', N'contacts', N'inventory')),
        CONSTRAINT CK_aor_inv_method CHECK (inventory_method IN (N'perpetual', N'periodic', N'both')),
        CONSTRAINT CK_aor_status CHECK (status IN (N'active', N'inactive')),
        CONSTRAINT CK_aor_approval CHECK (approval_level IN (N'none', N'accountant', N'manager', N'dual'))
      );`,

      `IF OBJECT_ID(N'dbo.accounting_operation_rule_lines', N'U') IS NULL
      CREATE TABLE dbo.accounting_operation_rule_lines (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        rule_id NVARCHAR(64) NOT NULL,
        line_order INT NOT NULL DEFAULT 1,
        debit_account_code NVARCHAR(40) NOT NULL,
        credit_account_code NVARCHAR(40) NOT NULL,
        amount_source NVARCHAR(64) NOT NULL DEFAULT N'goodsAmount',
        condition_expr NVARCHAR(200) NULL,
        formula_expr NVARCHAR(300) NOT NULL DEFAULT N'goodsAmount',
        description_template NVARCHAR(300) NULL,
        CONSTRAINT FK_aorl_rule FOREIGN KEY (rule_id) REFERENCES dbo.accounting_operation_rules(id) ON DELETE CASCADE
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_aorl_rule_order' AND object_id = OBJECT_ID(N'dbo.accounting_operation_rule_lines'))
      CREATE INDEX IX_aorl_rule_order ON dbo.accounting_operation_rule_lines(rule_id, line_order);`,

      `IF OBJECT_ID(N'dbo.accounting_config_versions', N'U') IS NULL
      CREATE TABLE dbo.accounting_config_versions (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        entity_type NVARCHAR(32) NOT NULL,
        entity_id NVARCHAR(64) NOT NULL,
        version_number INT NOT NULL,
        previous_version INT NULL,
        change_reason NVARCHAR(500) NOT NULL,
        effective_date DATE NULL,
        created_by NVARCHAR(120) NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        snapshot_json NVARCHAR(MAX) NOT NULL,
        CONSTRAINT CK_acv_entity_type CHECK (entity_type IN (N'general_config', N'operation_rule', N'account'))
      );`,

      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_acv_entity_created' AND object_id = OBJECT_ID(N'dbo.accounting_config_versions'))
      CREATE INDEX IX_acv_entity_created ON dbo.accounting_config_versions(entity_type, entity_id, created_at DESC);`,
    ],
  },
  {
    version: 11,
    name: '011_advanced_accounting_control',
    description:
      'توسعه موتور حسابداری با نسخه‌بندی کامل قوانین، سناریوهای ایزوله شبیه‌سازی سند و جدول مدیریت مغایرت‌گیری حسابداری و عملیاتی',
    statements: [
      // Extend existing accounting_operation_rules (NO duplicate rule tables)
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'company_id') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD company_id NVARCHAR(64) NOT NULL CONSTRAINT DF_aor_company_id DEFAULT N'default';`,
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'effective_from') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD effective_from DATE NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'effective_to') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD effective_to DATE NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'approved_by') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD approved_by NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'approved_at') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD approved_at DATETIME2 NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'previous_version_id') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD previous_version_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_operation_rules', N'rule_status') IS NULL
        ALTER TABLE dbo.accounting_operation_rules ADD rule_status NVARCHAR(24) NOT NULL CONSTRAINT DF_aor_rule_status DEFAULT N'active';`,
      `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_aor_rule_status' AND parent_object_id = OBJECT_ID(N'dbo.accounting_operation_rules'))
        ALTER TABLE dbo.accounting_operation_rules ADD CONSTRAINT CK_aor_rule_status CHECK (rule_status IN (N'draft', N'pending_approval', N'active', N'deprecated', N'rolled_back'));`,

      // Extend existing accounting_config_versions with full immutable rule versioning columns
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'company_id') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD company_id NVARCHAR(64) NOT NULL CONSTRAINT DF_acv_company_id DEFAULT N'default';`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'rule_code') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD rule_code NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'rule_name') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD rule_name NVARCHAR(160) NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'effective_from') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD effective_from DATE NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'effective_to') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD effective_to DATE NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'approved_by') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD approved_by NVARCHAR(120) NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'approved_at') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD approved_at DATETIME2 NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'previous_version_id') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD previous_version_id NVARCHAR(64) NULL;`,
      `IF COL_LENGTH(N'dbo.accounting_config_versions', N'rule_status') IS NULL
        ALTER TABLE dbo.accounting_config_versions ADD rule_status NVARCHAR(24) NOT NULL CONSTRAINT DF_acv_rule_status DEFAULT N'active';`,
      `IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_acv_rule_status' AND parent_object_id = OBJECT_ID(N'dbo.accounting_config_versions'))
        ALTER TABLE dbo.accounting_config_versions ADD CONSTRAINT CK_acv_rule_status CHECK (rule_status IN (N'draft', N'pending_approval', N'active', N'deprecated', N'rolled_back'));`,
      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_acv_company_rule_dates' AND object_id = OBJECT_ID(N'dbo.accounting_config_versions'))
        CREATE INDEX IX_acv_company_rule_dates ON dbo.accounting_config_versions(company_id, rule_code, effective_from, effective_to);`,

      // Isolated simulation scenarios (MUST NOT mutate live journal_vouchers, sequences, or inventory)
      `IF OBJECT_ID(N'dbo.AccountingSimulationScenarios', N'U') IS NULL
      CREATE TABLE dbo.AccountingSimulationScenarios (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        company_id NVARCHAR(64) NOT NULL DEFAULT N'default',
        branch_id NVARCHAR(64) NOT NULL DEFAULT N'default',
        fiscal_period_id NVARCHAR(64) NULL,
        title NVARCHAR(200) NOT NULL,
        source_module NVARCHAR(32) NOT NULL,
        operation_code NVARCHAR(64) NOT NULL,
        inventory_method NVARCHAR(16) NOT NULL,
        costing_method NVARCHAR(24) NOT NULL DEFAULT N'weighted_avg',
        input_json NVARCHAR(MAX) NOT NULL,
        result_json NVARCHAR(MAX) NOT NULL,
        rule_version NVARCHAR(64) NOT NULL,
        created_by NVARCHAR(120) NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_sim_inv_method CHECK (inventory_method IN (N'perpetual', N'periodic')),
        CONSTRAINT CK_sim_module CHECK (source_module IN (N'purchases', N'sales', N'receipts', N'payments', N'contacts', N'inventory'))
      );`,
      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_sim_company_created' AND object_id = OBJECT_ID(N'dbo.AccountingSimulationScenarios'))
        CREATE INDEX IX_sim_company_created ON dbo.AccountingSimulationScenarios(company_id, branch_id, created_at DESC);`,

      // Reconciliation results table (all 15 required columns + audit & resolution safeguards)
      `IF OBJECT_ID(N'dbo.ReconciliationResults', N'U') IS NULL
      CREATE TABLE dbo.ReconciliationResults (
        ReconciliationID NVARCHAR(64) NOT NULL PRIMARY KEY,
        CompanyID NVARCHAR(64) NOT NULL,
        BranchID NVARCHAR(64) NOT NULL DEFAULT N'default',
        ReconciliationType NVARCHAR(32) NOT NULL,
        AccountID NVARCHAR(64) NOT NULL,
        SourceModule NVARCHAR(32) NOT NULL,
        SourceBalance DECIMAL(19, 0) NOT NULL DEFAULT 0,
        AccountingBalance DECIMAL(19, 0) NOT NULL DEFAULT 0,
        DifferenceAmount DECIMAL(19, 0) NOT NULL DEFAULT 0,
        ReconciliationDate DATE NOT NULL,
        Status NVARCHAR(24) NOT NULL DEFAULT N'mismatched',
        Description NVARCHAR(1000) NULL,
        ResolutionType NVARCHAR(48) NULL,
        ResolvedBy NVARCHAR(120) NULL,
        ResolvedAt DATETIME2 NULL,
        accountant_note NVARCHAR(1000) NULL,
        diff_classification NVARCHAR(40) NULL,
        is_duplicate BIT NOT NULL DEFAULT 0,
        correction_voucher_id NVARCHAR(64) NULL,
        approved_by NVARCHAR(120) NULL,
        approved_at DATETIME2 NULL,
        source_refs_json NVARCHAR(MAX) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT CK_Recon_Type CHECK (ReconciliationType IN (N'contacts', N'inventory', N'cash', N'bank', N'notes_receivable', N'notes_payable')),
        CONSTRAINT CK_Recon_Status CHECK (Status IN (N'matched', N'mismatched', N'investigating', N'resolved', N'pending_approval', N'unresolved'))
      );`,
      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Recon_Scope_Date' AND object_id = OBJECT_ID(N'dbo.ReconciliationResults'))
        CREATE INDEX IX_Recon_Scope_Date ON dbo.ReconciliationResults(CompanyID, BranchID, ReconciliationDate DESC);`,
      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Recon_Status_Type' AND object_id = OBJECT_ID(N'dbo.ReconciliationResults'))
        CREATE INDEX IX_Recon_Status_Type ON dbo.ReconciliationResults(Status, ReconciliationType);`,
      `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Recon_Account' AND object_id = OBJECT_ID(N'dbo.ReconciliationResults'))
        CREATE INDEX IX_Recon_Account ON dbo.ReconciliationResults(AccountID, ReconciliationDate DESC);`,
    ],
  },
];

export function computeMigrationChecksum(migration: SqlMigrationDefinition): string {
  return crypto
    .createHash('sha256')
    .update(migration.statements.join('\n---\n'), 'utf8')
    .digest('hex');
}

export function getLatestSchemaVersion(): number {
  return SQL_MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
}

export async function runSqlMigrations(
  pool: sql.ConnectionPool,
  sqlLib: typeof sql
): Promise<{
  currentVersion: number;
  appliedNow: AppliedMigrationRecord[];
  allApplied: AppliedMigrationRecord[];
}> {
  // Ensure migration history table exists first
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
    CREATE TABLE dbo.schema_migrations (
      version INT NOT NULL PRIMARY KEY,
      name NVARCHAR(160) NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
  `);

  const existingRes = await pool.request().query(`
    SELECT version, name, checksum, applied_at
    FROM dbo.schema_migrations
    ORDER BY version ASC;
  `);

  const existingMap = new Map<number, AppliedMigrationRecord>();
  for (const row of existingRes.recordset as Array<{
    version: number;
    name: string;
    checksum: string;
    applied_at: Date | string;
  }>) {
    existingMap.set(Number(row.version), {
      version: Number(row.version),
      name: String(row.name),
      checksum: String(row.checksum).trim(),
      appliedAt:
        row.applied_at instanceof Date ? row.applied_at.toISOString() : String(row.applied_at),
    });
  }

  const appliedNow: AppliedMigrationRecord[] = [];
  const ordered = [...SQL_MIGRATIONS].sort((a, b) => a.version - b.version);

  for (const mig of ordered) {
    const checksum = computeMigrationChecksum(mig);
    const already = existingMap.get(mig.version);
    if (already) {
      if (already.checksum !== checksum) {
        throw new Error(
          `تغییر غیرمجاز در migration شماره ${mig.version} (${mig.name}) شناسایی شد؛ برای حفظ سلامت دیتابیس اجرا متوقف شد.`
        );
      }
      continue;
    }

    const tx = new sqlLib.Transaction(pool);
    await tx.begin();
    try {
      for (const stmt of mig.statements) {
        await new sqlLib.Request(tx).query(stmt);
      }
      const recReq = new sqlLib.Request(tx);
      recReq.input('version', sqlLib.Int, mig.version);
      recReq.input('name', sqlLib.NVarChar(160), mig.name);
      recReq.input('checksum', sqlLib.Char(64), checksum);
      await recReq.query(`
        INSERT INTO dbo.schema_migrations (version, name, checksum)
        VALUES (@version, @name, @checksum);
      `);
      await tx.commit();

      const appliedRec: AppliedMigrationRecord = {
        version: mig.version,
        name: mig.name,
        checksum,
        appliedAt: new Date().toISOString(),
      };
      appliedNow.push(appliedRec);
      existingMap.set(mig.version, appliedRec);
    } catch (err) {
      await tx.rollback().catch(() => {
        // ignore rollback error after original failure
      });
      throw err;
    }
  }

  const allApplied = Array.from(existingMap.values()).sort((a, b) => a.version - b.version);
  const currentVersion = allApplied.length > 0 ? allApplied[allApplied.length - 1].version : 0;

  // Seed default branch, warehouse, admin group, and monotonic document counters idempotently
  await seedCoreDefaultsIfEmpty(pool, sqlLib);

  return { currentVersion, appliedNow, allApplied };
}

export async function seedCoreDefaultsIfEmpty(pool: sql.ConnectionPool, sqlLib: typeof sql): Promise<void> {
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM dbo.branches WHERE id = N'br-main')
      INSERT INTO dbo.branches (id, code, name, is_default, is_active)
      VALUES (N'br-main', N'BR-01', N'شعبه مرکزی', 1, 1);

    IF NOT EXISTS (SELECT 1 FROM dbo.warehouses WHERE id = N'wh-main')
      INSERT INTO dbo.warehouses (id, branch_id, code, name, warehouse_type, is_default, is_active)
      VALUES (N'wh-main', N'br-main', N'WH-01', N'انبار مرکزی', N'main', 1, 1);

    IF NOT EXISTS (SELECT 1 FROM dbo.user_groups WHERE id = N'grp-admin')
      INSERT INTO dbo.user_groups (id, name, description, is_system, is_active)
      VALUES (N'grp-admin', N'مدیر سیستم', N'دسترسی کامل به تمام بخش‌های میزان', 1, 1);

    IF NOT EXISTS (SELECT 1 FROM dbo.user_groups WHERE id = N'grp-cashier')
      INSERT INTO dbo.user_groups (id, name, description, is_system, is_active)
      VALUES (N'grp-cashier', N'صندوق‌دار', N'دسترسی محدود به فروش و دریافت', 1, 1);
  `);

  const defaults: Array<[string, string, number]> = [
    ['sale_invoice', 'ف', 2001],
    ['purchase_invoice', 'خ', 1001],
    ['inventory_voucher_in', 'ر', 1001],
    ['inventory_voucher_out', 'ح', 1001],
    ['warehouse_transfer', 'ح', 1001],
  ];
  for (const [key, prefix, start] of defaults) {
    const req = pool.request();
    req.input('key', sqlLib.NVarChar(64), key);
    req.input('prefix', sqlLib.NVarChar(16), prefix);
    req.input('start', sqlLib.BigInt, start);
    await req.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.document_counters WHERE counter_key = @key)
        INSERT INTO dbo.document_counters (counter_key, prefix, next_value)
        VALUES (@key, @prefix, @start);
    `);
  }

  const cashierPerms = [
    'dashboard_view',
    'sales_view',
    'sales_create',
    'inventory_view',
    'treasury_view',
    'treasury_receipt',
    'contacts_view',
  ];
  for (const perm of cashierPerms) {
    const req = pool.request();
    req.input('groupId', sqlLib.NVarChar(64), 'grp-cashier');
    req.input('perm', sqlLib.NVarChar(80), perm);
    await req.query(`
      IF NOT EXISTS (
        SELECT 1 FROM dbo.user_group_permissions
        WHERE group_id = @groupId AND permission_key = @perm
      )
        INSERT INTO dbo.user_group_permissions (group_id, permission_key, is_allowed)
        VALUES (@groupId, @perm, 1);
    `);
  }

  // Seed default main cash account so treasury is ready on first run
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.financial_accounts', N'U') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.financial_accounts WHERE id = N'acc-cash-main')
      INSERT INTO dbo.financial_accounts (
        id, code, name, account_type, opening_balance, current_balance, is_active
      ) VALUES (
        N'acc-cash-main', N'CASH-01', N'صندوق اصلی فروشگاه', N'cash', 0, 0, 1
      );
  `);

  // Seed active open fiscal period if none exists yet
  const nowYear = new Date().getUTCFullYear();
  let jalaliYear = nowYear - 621;
  try {
    const fyDigits = new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric' })
      .format(new Date())
      .replace(/\D/g, '');
    const parsed = Number(fyDigits);
    if (Number.isInteger(parsed) && parsed >= 1380 && parsed <= 1450) {
      jalaliYear = parsed;
    }
  } catch {
    // Fallback already computed above
  }
  const fpReq = pool.request();
  fpReq.input('fpId', sqlLib.NVarChar(64), `fp-${jalaliYear}`);
  fpReq.input('fpCode', sqlLib.NVarChar(32), `FY-${jalaliYear}`);
  fpReq.input('fpTitle', sqlLib.NVarChar(120), `سال مالی ${jalaliYear}`);
  fpReq.input('startDate', sqlLib.Date, new Date(Date.UTC(nowYear, 2, 21)));
  fpReq.input('endDate', sqlLib.Date, new Date(Date.UTC(nowYear + 1, 2, 20)));
  await fpReq.query(`
    IF OBJECT_ID(N'dbo.fiscal_periods', N'U') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.fiscal_periods)
      INSERT INTO dbo.fiscal_periods (id, code, title, start_date, end_date, status)
      VALUES (@fpId, @fpCode, @fpTitle, @startDate, @endDate, N'open');
  `);
}
