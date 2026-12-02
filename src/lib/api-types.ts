import type { InvoiceStatus } from "@/lib/billing";

export type Role = "manager" | "staff" | "tenant";

export interface SessionMembership {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: Role;
}

export interface SessionSummary {
  user: {
    id: string;
    email: string | null;
    name: string;
  };
  memberships: SessionMembership[];
}

export interface LeaseSummary {
  id: string;
  organizationId: string;
  organizationName: string;
  status: string;
  startDate: string;
  endDate: string;
  monthlyRentSen: number;
  depositSen: number;
  unit: {
    id: string;
    label: string;
    address: string | null;
    monthlyRentSen: number;
  };
  tenant: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
  };
  totals: {
    billedSen: number;
    paidSen: number;
    outstandingSen: number;
    overdueCount: number;
    invoiceCount: number;
    pendingPaymentCount: number;
  };
  nextDueDate: string | null;
  nextDueSen: number;
  createdAt: string;
}

export interface LeaseDetail {
  lease: {
    id: string;
    orgId: string;
    status: string;
    startDate: string;
    endDate: string;
    monthlyRentSen: number;
    depositSen: number;
    unit: {
      id: string;
      label: string;
      address: string | null;
    };
    tenant: {
      id: string;
      fullName: string;
      email: string;
      phone: string | null;
    };
    createdAt: string;
  };
  invoices: LeaseInvoice[];
  payments: LeasePayment[];
}

export interface LeaseInvoice {
  id: string;
  kind: "deposit" | "rent";
  periodIndex: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  amountSen: number;
  paidSen: number;
  outstandingSen: number;
  status: InvoiceStatus;
  voidedAt: string | null;
}

export interface LeasePayment {
  id: string;
  amountSen: number;
  method: string;
  status: string;
  slipPath: string | null;
  reference: string | null;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
  allocations: Array<{ invoiceId: string; amountSen: number }>;
}

export interface CollectionsMonth {
  month: string;
  totalSen: number;
  paymentCount: number;
}

export interface CollectionsReport {
  organizationId: string;
  from: string;
  to: string;
  currency: "MYR";
  totalSen: number;
  paymentCount: number;
  months: CollectionsMonth[];
}

export interface LeaseOptions {
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  units: Array<{
    id: string;
    label: string;
    address: string | null;
    monthlyRentSen: number;
  }>;
  tenants: Array<{
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
  }>;
}

export interface PaymentMutationResult {
  paymentId: string;
  created?: boolean;
  status: string;
  amountSen: number;
  allocations: Array<{ invoiceId: string; amountSen: number }>;
}

export interface CreateLeaseResult {
  leaseId: string;
  invoiceCount: number;
}

export interface GatewayBillResult {
  billId: string;
  billRef: string;
  invoiceId: string;
  amountSen: number;
  status: string;
  expiresAt: string | null;
  created: boolean;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}
