import type { Role } from './rbac.js';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  is_active: boolean;
  sso_provider?: string | null;
}

export interface CategoryDTO {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  parent_name?: string | null;
  description: string | null;
  tags: string[];
  product_count?: number;
}

export interface WarehouseBinDTO {
  id: number;
  warehouse_id: number;
  warehouse_name?: string;
  bin_code: string;
  aisle: string;
  rack: string;
  shelf: string;
  bin: string;
  capacity: number;
  is_active: boolean;
}

export interface WarehouseDTO {
  id: number;
  name: string;
  code: string;
  address: string;
  bin_code: string;
  capacity_units: number;
  is_active: boolean;
  total_units?: number;
  sku_count?: number;
  bins?: WarehouseBinDTO[];
}

export interface ProductInventoryLevelDTO {
  id: number;
  product_id: number;
  warehouse_id: number;
  warehouse_name: string;
  warehouse_code: string;
  bin_id: number | null;
  bin_code: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  quantity_available: number;
  batch_lot: string | null;
  expiry_date: string | null;
}

export interface ProductVariant {
  name: string;
  sku_suffix: string;
  attributes: Record<string, string>;
}

export interface ProductDTO {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  description: string | null;
  category_id: number | null;
  category_name: string | null;
  unit_of_measure: string;
  reorder_point: number;
  /** Omitted for Warehouse Staff at API layer */
  cost_price?: number;
  selling_price: number;
  variants: ProductVariant[];
  is_active: boolean;
  total_on_hand: number;
  total_reserved: number;
  total_available: number;
  stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  levels?: ProductInventoryLevelDTO[];
  created_at: string;
  updated_at: string;
}

export interface StockTransactionDTO {
  id: number;
  product_id: number;
  product_name?: string;
  sku?: string;
  warehouse_id: number;
  warehouse_name?: string;
  bin_id: number | null;
  bin_code?: string | null;
  type: 'IN' | 'OUT' | 'ADJUST' | 'TRANSFER';
  quantity_change: number;
  unit_cost?: number | null;
  reason: string | null;
  reference_type: string | null;
  reference_id: string | null;
  user_id: number;
  user_name?: string;
  user_email?: string;
  timestamp: string;
}

export interface PartnerDTO {
  id: number;
  type: 'SUPPLIER' | 'CUSTOMER';
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  lead_time_days: number;
  payment_terms: string | null;
  is_active: boolean;
  order_count?: number;
  total_order_value?: number;
}

export type OrderType = 'PURCHASE' | 'SALES';
export type OrderStatus = 'DRAFT' | 'APPROVED' | 'SHIPPED' | 'RECEIVED' | 'CANCELLED';

export interface OrderItemDTO {
  id: number;
  order_id: number;
  product_id: number;
  sku?: string;
  product_name?: string;
  unit_of_measure?: string;
  quantity_ordered: number;
  quantity_fulfilled: number;
  unit_price?: number;
}

export interface OrderDTO {
  id: number;
  order_number: string;
  type: OrderType;
  partner_id: number;
  partner_name?: string;
  warehouse_id: number;
  warehouse_name?: string;
  status: OrderStatus;
  order_date: string;
  expected_date: string | null;
  total_amount?: number;
  notes: string | null;
  created_by: number;
  created_by_name?: string;
  approved_by: number | null;
  approved_by_name?: string | null;
  items?: OrderItemDTO[];
  created_at: string;
}
