'use client';
import { useUnits } from '@/lib/hooks/useUnits';

import React, { useState, useEffect } from 'react';
import { taxLabel } from '@/lib/default-tax-client';
import { useParams, useRouter } from 'next/navigation';
import {
  Receipt,
  Printer,
  Building2,
  Boxes,
  Truck,
  CheckCircle2,
  Package,
  Barcode,
  FolderLock,
  UploadCloud,
  ExternalLink,
  CreditCard,
  X,
  XCircle,
  Scale,
  PieChart,
  Pencil,
  Mail,
  Download,
  Eye,
  MoreHorizontal,
  Send,
  Trash2,
  Copy,
  RotateCcw,
  FilePen,
  AlertTriangle,
} from 'lucide-react';
import { formatMoney, formatDate } from '@/lib/utils';
import { TaxInvoice, Shipment, CloudDocument, User } from '@/types/erp';
import { fetchCurrentUserCached, getCurrentUserCachedSync } from '@/lib/client-cache';
import PrintableDocumentModal from '@/components/pdf/PrintableDocumentModal';
import { CostSalesSheetCard } from '@/components/invoices/CostSalesSheetCard';
import { ShipmentDocuments } from '@/components/invoices/ShipmentDocuments';
import { ShipmentDetailsCard } from '@/components/invoices/ShipmentDetailsCard';
import CloudinaryUploadModal from '@/components/documents/CloudinaryUploadModal';
import { Button, LinkButton } from '@/components/ui/Button';
import { StatusBadge, Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { PageHeader } from '@/components/ui/PageHeader';
import { ConfirmDialog, Drawer } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { FreightSummaryPanel } from '@/components/freight/FreightSummaryPanel';
import { FreightAllocationModal, FreightAllocationItem } from '@/components/freight/FreightAllocationModal';
import { FreightAllocationMethod } from '@/lib/freight';
import { hasPermission, isDepotRole } from '@/lib/rbac';
import DraftInvoiceEditor from '@/components/invoices/DraftInvoiceEditor';
import { Textarea } from '@/components/ui/Input';
import Link from 'next/link';
import { Modal } from '@/components/ui/Modal';
import { SendEmailModal } from '@/components/email/SendEmailModal';
import { incotermLine, printableDelivery } from '@/lib/documents/terms';
import { EmailHistory } from '@/components/email/EmailHistory';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/DropdownMenu';

export default function InvoiceDetailPage() {
  const { fmt } = useUnits();
  const { toast } = useToast();
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [currentUser, setCurrentUser] = useState<User>(
    () => (getCurrentUserCachedSync()?.user as User) || ({
      id: 'usr-admin',
      name: 'Super Admin',
      role: 'SUPER_ADMIN',
      email: 'admin@arib.com',
      status: 'ACTIVE',
    } as User)
  );
  const [invoice, setInvoice] = useState<TaxInvoice | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [reissueOpen, setReissueOpen] = useState(false);
  const [reissueReason, setReissueReason] = useState('');
  const [isReissuing, setIsReissuing] = useState(false);
  const [reissueError, setReissueError] = useState('');
  const [issueStock, setIssueStock] = useState<any[]>([]);
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [documents, setDocuments] = useState<CloudDocument[]>([]);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isPackingModalOpen, setIsPackingModalOpen] = useState(false);
  const [isShippingModalOpen, setIsShippingModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isPicking, setIsPicking] = useState(false);
  const [isPacking, setIsPacking] = useState(false);
  const [isShipping, setIsShipping] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isFreightEditOpen, setIsFreightEditOpen] = useState(false);
  const [isSavingFreight, setIsSavingFreight] = useState(false);
  const [freightActualWeightKg, setFreightActualWeightKg] = useState(0);
  const [freightVolumetricWeightKg, setFreightVolumetricWeightKg] = useState(0);
  const [freightRatePerKg, setFreightRatePerKg] = useState(0);
  const [additionalFreightCharges, setAdditionalFreightCharges] = useState(0);
  const [isFreightManualOverride, setIsFreightManualOverride] = useState(false);
  const [manualTotalFreight, setManualTotalFreight] = useState(0);
  const [isAllocateModalOpen, setIsAllocateModalOpen] = useState(false);
  const [isSavingAllocation, setIsSavingAllocation] = useState(false);
  const [isEmailOpen, setIsEmailOpen] = useState(false);
  const [emailRefresh, setEmailRefresh] = useState(0);
  const [issueOpen, setIssueOpen] = useState(false);
  const [isIssuing, setIsIssuing] = useState(false);
  const [issueError, setIssueError] = useState('');
  const [issuedNumber, setIssuedNumber] = useState<string | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentChoice, setPaymentChoice] = useState<'UNPAID' | 'PARTIALLY_PAID' | 'PAID'>('PAID');
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Packing modal fields
  const [packedBy, setPackedBy] = useState('');
  const [boxCount, setBoxCount] = useState(1);
  const [totalWeight, setTotalWeight] = useState(4.5);
  const [lengthCm, setLengthCm] = useState(40);
  const [widthCm, setWidthCm] = useState(30);
  const [heightCm, setHeightCm] = useState(25);
  const [packagePhotoUrl, setPackagePhotoUrl] = useState('');

  // Shipping modal fields
  const [courier, setCourier] = useState('DHL_EXPRESS');
  const [carriers, setCarriers] = useState<{ id: string; name: string }[]>([]);
  const [carrierId, setCarrierId] = useState('');
  useEffect(() => { fetch('/api/carriers?active=1', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])).then((l) => { const a = Array.isArray(l) ? l : l?.carriers || []; setCarriers(a); if (a[0]) setCarrierId((c) => c || a[0].id); }).catch(() => {}); }, []);
  const [awbNumber, setAwbNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [shippingCost, setShippingCost] = useState(180);
  const [awbDocUrl, setAwbDocUrl] = useState('');

  const loadData = async () => {
    try {
      const authData = await fetchCurrentUserCached();
      if (authData?.authenticated && authData.user) {
        setCurrentUser(authData.user);
      }

      const res = await fetch(`/api/invoices/${id}`);
      if (res.ok) {
        const inv = await res.json();
        setInvoice(inv);
        setFreightActualWeightKg(inv.actualWeightKg || 0);
        setFreightVolumetricWeightKg(inv.volumetricWeightKg || 0);
        setFreightRatePerKg(inv.freightRatePerKg || 0);
        setAdditionalFreightCharges(inv.additionalFreightCharges || 0);
        setIsFreightManualOverride(Boolean(inv.freightIsManualOverride));
        setManualTotalFreight(inv.freightIsManualOverride ? inv.shippingCost || 0 : 0);
        if (inv.shipment) {
          setShipment(inv.shipment);
        } else if (inv.shipmentId) {
          try {
            const shpRes = await fetch(`/api/shipments/${inv.shipmentId}`);
            if (shpRes.ok) {
              const shp = await shpRes.json();
              setShipment(shp);
            }
          } catch {}
        }

        try {
          const docsRes = await fetch(`/api/documents?entityId=${inv.id}`);
          if (docsRes.ok) {
            const docs = await docsRes.json();
            setDocuments(Array.isArray(docs) ? docs : []);
          }
        } catch {}

        if (!packedBy && authData?.user?.name) setPackedBy(authData.user.name);
        if (!awbNumber) setAwbNumber(`DHL-${Math.floor(1000000000 + Math.random() * 9000000000)}`);
      } else {
        setInvoice(null);
      }
    } catch (error) {
      console.error('Error loading invoice:', error);
      setInvoice(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  // Links from "Tax Invoice Created" (?edit=1 / ?issue=1) open the editor or the issue step straight away.
  const openedFromLink = React.useRef(false);
  useEffect(() => {
    if (!invoice || openedFromLink.current || invoice.documentStatus !== 'DRAFT') return;
    openedFromLink.current = true;
    const q = new URLSearchParams(window.location.search);
    if (q.get('edit') === '1') setEditorOpen(true);
    else if (q.get('issue') === '1') { setIssueError(''); setIssueStock([]); setIssuedNumber(null); setIssueOpen(true); }
    if (q.has('edit') || q.has('issue')) window.history.replaceState(null, '', window.location.pathname);
  }, [invoice]);

  if (isLoading) {
    return (
      <div className="py-24 text-center space-y-4">
        <div className="text-muted text-xs animate-pulse">Loading tax invoice document...</div>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="py-24 text-center space-y-4">
        <div className="text-muted text-sm font-semibold">Tax Invoice Not Found</div>
        <LinkButton href="/invoices" variant="outline" size="sm">
          Back to Invoices
        </LinkButton>
      </div>
    );
  }

  const isDepotUser = isDepotRole(currentUser.role);
  const canWrite = hasPermission(currentUser.role, 'invoices.write');
  const docStatus = invoice.documentStatus || 'ISSUED';
  const isDraft = docStatus === 'DRAFT';
  const isCancelled = docStatus === 'CANCELLED' || invoice.fulfilmentStatus === 'CANCELLED';
  // Commercial status shown to the user: Draft / Issued / Sent, then Partially Paid / Paid, or Cancelled.
  const displayStatus = isCancelled ? 'CANCELLED' : isDraft ? 'DRAFT' : invoice.paymentStatus !== 'UNPAID' ? invoice.paymentStatus : docStatus;
  const pdfUrl = `/api/document-pdf/TAX_INVOICE/${invoice.id}`;
  // Downloads through fetch so a problem (e.g. the company stamp image cannot be loaded) is shown instead of a dead download.
  const downloadPdf = async () => {
    try {
      const r = await fetch(pdfUrl, { credentials: 'same-origin' });
      if (!r.ok) {
        let msg = 'The PDF could not be generated.';
        try { msg = (await r.json()).error || msg; } catch {}
        toast({ title: 'PDF not downloaded', description: msg, variant: 'error' });
        return;
      }
      const warn = r.headers.get('X-Pdf-Warning');
      if (warn) toast({ title: 'PDF downloaded with a warning', description: decodeURIComponent(warn), variant: 'error' });
      const blob = await r.blob();
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `${invoice.invoiceNumber || 'invoice'}.pdf`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e: any) {
      toast({ title: 'PDF not downloaded', description: e?.message || 'Network error', variant: 'error' });
    }
  };
  const canEmail = canWrite && !isDraft && !isCancelled;
  const wasEmailed = docStatus === 'SENT' || Boolean(invoice.lastEmailedAt);
  // Only a draft is edited in place. An issued invoice is final and is corrected with Cancel & Reissue.
  const canEditDraft = canWrite && isDraft;
  const canReissue =
    canWrite && !isDraft && !isCancelled && invoice.paymentStatus === 'UNPAID' &&
    !['SHIPPED', 'DELIVERED', 'CANCELLED'].includes(invoice.fulfilmentStatus);
  const hasLineDiscount = (invoice.items || []).some((i) => (Number(i.discountPercent) || 0) > 0);
  const isClosedInvoice = invoice.fulfilmentStatus === 'CANCELLED' || invoice.fulfilmentStatus === 'DELIVERED';
  const hasFreightAllocation = (invoice.items || []).some((it) => (it.allocatedFreight || 0) > 0);
  const canAllocateFreight = !isDepotUser && (invoice.shippingCost || 0) > 0 && (invoice.items?.length || 0) > 0;

  const handleIssue = async () => {
    setIsIssuing(true);
    setIssueError('');
    setIssueStock([]);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedUpdatedAt: invoice.updatedAt }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (Array.isArray(d.stock)) setIssueStock(d.stock);
        throw new Error(d.error || 'Could not issue the invoice.');
      }
      setIssuedNumber(d.invoiceNumber);
      toast({ title: `Tax Invoice ${d.invoiceNumber} issued successfully.`, variant: 'success' });
      if (d.invoiceNumber && id !== invoice.id) router.replace(`/invoices/${invoice.id}`);
      loadData();
    } catch (err: any) {
      setIssueError(err.message);
    } finally {
      setIsIssuing(false);
    }
  };

  const handleSavePayment = async () => {
    setIsSavingPayment(true);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentStatus: paymentChoice }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not record the payment.');
      toast({ title: 'Payment status updated', variant: 'success' });
      setPaymentOpen(false);
      loadData();
    } catch (err: any) {
      toast({ title: err.message, variant: 'error' });
    } finally {
      setIsSavingPayment(false);
    }
  };

  const handleDeleteDraft = async () => {
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}`, { method: 'DELETE' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not delete the draft.');
      toast({ title: 'Draft invoice deleted', variant: 'success' });
      router.push('/invoices');
    } catch (err: any) {
      toast({ title: err.message, variant: 'error' });
      setIsDeleting(false);
    }
  };

  const handleReissue = async () => {
    if (!invoice) return;
    setIsReissuing(true);
    setReissueError('');
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/reissue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reissueReason }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not correct the invoice.');
      toast({ title: `${invoice.invoiceNumber} cancelled`, description: 'A draft copy is open for your corrections.', variant: 'success' });
      setReissueOpen(false);
      router.push(`/invoices/${d.id}?edit=1`);
    } catch (err: any) {
      setReissueError(err.message);
    } finally {
      setIsReissuing(false);
    }
  };

  const openIssue = () => { setIssueError(''); setIssueStock([]); setIssuedNumber(null); setIssueOpen(true); };

  const handlePickAll = async () => {
    if (!invoice) return;
    setIsPicking(true);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/pick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        setInvoice((prev) => (prev ? { ...prev, ...(data.invoice || data) } : data.invoice || data));
      } else {
        await fetch(`/api/invoices/${invoice.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fulfilmentStatus: 'PROCESSING' }),
        });
      }
    } catch (e) {
      console.warn('Pick status update error:', e);
    } finally {
      setIsPicking(false);
      loadData();
    }
  };

  const handlePackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    setIsPacking(true);
    try {
      const payload = {
        packedBy,
        packageCount: Number(boxCount),
        totalWeightKg: Number(totalWeight),
        lengthCm: Number(lengthCm),
        widthCm: Number(widthCm),
        heightCm: Number(heightCm),
        packagePhotoUrl,
      };
      const res = await fetch(`/api/invoices/${invoice.id}/pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        setInvoice((prev) => (prev ? { ...prev, ...(data.invoice || data) } : data.invoice || data));
      } else {
        await fetch(`/api/invoices/${invoice.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fulfilmentStatus: 'PACKED',
            ...payload,
          }),
        });
      }
    } catch (e) {
      console.warn('Pack status update error:', e);
    } finally {
      setIsPacking(false);
      setIsPackingModalOpen(false);
      loadData();
    }
  };

  const handleShipSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    setIsShipping(true);
    try {
      const payload = {
        ...(carriers.length ? { carrierId } : { courier }),
        airwayBillNumber: awbNumber,
        trackingUrl,
        shippingCost: Number(shippingCost),
        weightKg: Number(totalWeight),
        packageCount: Number(boxCount),
        airwayBillDocUrl: awbDocUrl,
      };
      const res = await fetch(`/api/invoices/${invoice.id}/ship`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.invoice) setInvoice(data.invoice);
        if (data.shipment) setShipment(data.shipment);
      } else {
        await fetch(`/api/invoices/${invoice.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fulfilmentStatus: 'SHIPPED',
            ...payload,
          }),
        });
      }
    } catch (e) {
      console.warn('Ship status update error:', e);
    } finally {
      setIsShipping(false);
      setIsShippingModalOpen(false);
      loadData();
    }
  };

  const handleSaveFreight = async () => {
    if (!invoice) return;
    setIsSavingFreight(true);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          freight: {
            actualWeightKg: freightActualWeightKg,
            volumetricWeightKg: freightVolumetricWeightKg,
            freightRatePerKg,
            additionalFreightCharges,
            isManualOverride: isFreightManualOverride,
            manualTotalFreight,
          },
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Failed to update freight');
      }
      toast({ title: 'Freight updated', variant: 'success' });
      setIsFreightEditOpen(false);
      loadData();
    } catch (err: any) {
      toast({ title: err.message || 'Could not update freight', variant: 'error' });
    } finally {
      setIsSavingFreight(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-5xl mx-auto pb-16">
      {/* Header Bar */}
      <PageHeader
        breadcrumbs={[{ label: 'Tax Invoices', href: '/invoices' }, { label: invoice.invoiceNumber }]}
        title={
          <span className="inline-flex items-center gap-2.5">
            <span className="font-mono">{isDraft ? 'Draft Invoice' : invoice.invoiceNumber}</span>
            <StatusBadge status={displayStatus} />
            {!isDraft && !isCancelled && <StatusBadge status={invoice.fulfilmentStatus} />}
          </span>
        }
        description={
          <>
            Customer: <strong className="text-ink">{invoice.customerCompany || invoice.customerName}</strong> · Assigned Hub: <strong className="text-ink">{invoice.depotName || 'Depot'}</strong>
            {invoice.proformaNumber && <> · From proforma <strong className="text-ink font-mono">{invoice.proformaNumber}</strong></>}
            {invoice.amendsInvoiceId && <> · Replaces cancelled <Link href={`/invoices/${invoice.amendsInvoiceId}`} className="font-mono font-semibold text-primary hover:underline">{invoice.amendsInvoiceNumber}</Link></>}
            {invoice.replacedBy && <> · Replaced by <Link href={`/invoices/${invoice.replacedBy.id}`} className="font-mono font-semibold text-primary hover:underline">{invoice.replacedBy.documentStatus === 'DRAFT' ? 'a draft' : invoice.replacedBy.invoiceNumber}</Link></>}
            {isDraft && <> · The invoice number is assigned when it is issued.</>}
          </>
        }
        actions={
          <>
            {canEditDraft && (
              <Button size="sm" variant="outline" iconLeft={<Pencil className="h-3.5 w-3.5 text-primary" />} onClick={() => setEditorOpen(true)}>
                Edit Invoice
              </Button>
            )}
            <Button size="sm" variant="outline" className="hidden sm:inline-flex" iconLeft={<Eye className="h-3.5 w-3.5 text-muted" />} onClick={() => setIsPrintModalOpen(true)}>
              Preview
            </Button>
            {!isDraft && (
              <Button size="sm" variant="outline" className="hidden sm:inline-flex" iconLeft={<Download className="h-3.5 w-3.5 text-muted" />} onClick={downloadPdf}>Download PDF</Button>
            )}
            {isDraft && canWrite && (
              <Button size="sm" iconLeft={<Send className="h-3.5 w-3.5" />} onClick={openIssue}>
                Issue Invoice
              </Button>
            )}
            {canEmail && (
              <Button size="sm" variant={wasEmailed ? 'outline' : 'primary'} iconLeft={<Mail className="h-3.5 w-3.5" />} onClick={() => setIsEmailOpen(true)}>
                {wasEmailed ? 'Resend Email' : 'Send Email'}
              </Button>
            )}
            {canWrite && !isDraft && !isCancelled && invoice.paymentStatus !== 'PAID' && (
              <Button size="sm" variant="outline" iconLeft={<CreditCard className="h-3.5 w-3.5 text-primary" />}
                onClick={() => { setPaymentChoice('PAID'); setPaymentOpen(true); }}>
                Record Payment
              </Button>
            )}

            {invoice.fulfilmentStatus === 'READY_FOR_PACKING' && (
              <Button
                size="sm"
                loading={isPicking}
                iconLeft={<Boxes className="h-3.5 w-3.5" />}
                onClick={handlePickAll}
                className="bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs"
              >
                Confirm Picked
              </Button>
            )}

            {invoice.fulfilmentStatus === 'PROCESSING' && (
              <Button
                size="sm"
                loading={isPacking}
                iconLeft={<Package className="h-3.5 w-3.5" />}
                onClick={() => setIsPackingModalOpen(true)}
                className="bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs"
              >
                Pack Order
              </Button>
            )}

            {invoice.fulfilmentStatus === 'PACKED' && (
              <Button
                size="sm"
                loading={isShipping}
                iconLeft={<Truck className="h-3.5 w-3.5" />}
                onClick={() => setIsShippingModalOpen(true)}
                className="bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs"
              >
                Ship Order
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" iconLeft={<MoreHorizontal className="h-3.5 w-3.5" />}>More</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem className="sm:hidden" onSelect={() => setIsPrintModalOpen(true)}><Eye className="h-3.5 w-3.5" /> Preview</DropdownMenuItem>
                {!isDraft && <DropdownMenuItem className="sm:hidden" onSelect={() => { downloadPdf(); }}><Download className="h-3.5 w-3.5" /> Download PDF</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => setIsPrintModalOpen(true)}><Printer className="h-3.5 w-3.5" /> Print</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setIsUploadModalOpen(true)}><UploadCloud className="h-3.5 w-3.5" /> Attach document</DropdownMenuItem>
                {(invoice as any).portalUrl && (
                  <>
                    <DropdownMenuItem onSelect={() => window.open((invoice as any).portalUrl, '_blank')}><ExternalLink className="h-3.5 w-3.5" /> Open customer portal</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => { navigator.clipboard?.writeText((invoice as any).portalUrl); toast({ title: 'Customer link copied', variant: 'success' }); }}><Copy className="h-3.5 w-3.5" /> Copy customer link</DropdownMenuItem>
                  </>
                )}
                {canWrite && invoice.paymentStatus === 'PAID' && !isCancelled && (
                  <DropdownMenuItem onSelect={() => { setPaymentChoice('PAID'); setPaymentOpen(true); }}><CreditCard className="h-3.5 w-3.5" /> Change payment status</DropdownMenuItem>
                )}
                {canWrite && isDraft && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => setDeleteOpen(true)}><Trash2 className="h-3.5 w-3.5" /> Delete draft</DropdownMenuItem>
                  </>
                )}
                {canReissue && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => { setReissueReason(''); setReissueError(''); setReissueOpen(true); }}><RotateCcw className="h-3.5 w-3.5" /> Correct invoice (Cancel &amp; Reissue)</DropdownMenuItem>
                  </>
                )}
                {canWrite && !isDraft && !isCancelled && invoice.fulfilmentStatus !== 'DELIVERED' && invoice.fulfilmentStatus !== 'SHIPPED' && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => setIsCancelModalOpen(true)}><XCircle className="h-3.5 w-3.5" /> Cancel invoice</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {isDraft && canWrite && (
        <Card className="p-4 border-amber-200 bg-amber-50/60 flex flex-col sm:flex-row sm:items-center gap-3">
          <FilePen className="h-5 w-5 text-amber-600 shrink-0" />
          <div className="flex-1 text-xs text-amber-900">
            <div className="text-sm font-semibold">Draft tax invoice — review before issuing</div>
            Edit the customer, dispatch depot, terms, products, prices, discounts, tax, freight and charges. Stock is checked when you issue; the depot sees the order only after that.
            {invoice.proformaNumber && <> The original proforma <span className="font-mono font-semibold">{invoice.proformaNumber}</span> is not changed.</>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" iconLeft={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditorOpen(true)}>Edit Invoice</Button>
            <Button size="sm" variant="outline" iconLeft={<Download className="h-3.5 w-3.5" />} onClick={downloadPdf}>Draft PDF</Button>
            <Button size="sm" iconLeft={<Send className="h-3.5 w-3.5" />} onClick={openIssue}>Issue Invoice</Button>
          </div>
        </Card>
      )}

      {/* Financial Document View */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Document Body */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="overflow-hidden">
            <div className="p-4 border-b border-line-soft bg-surface flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
                Tax Invoice Items ({invoice.items?.length || 0})
              </h3>
              <span className="text-xs font-mono font-semibold text-ink-secondary">Currency: {invoice.currency || 'USD'}</span>
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface border-b border-line text-muted uppercase tracking-wider font-semibold text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4">Item & SKU</th>
                    <th className="py-2.5 px-4">Serial Numbers</th>
                    <th className="py-2.5 px-4 text-center">Qty</th>
                    {!isDepotUser && <th className="py-2.5 px-4 text-right">Unit Price</th>}
                    {!isDepotUser && hasLineDiscount && <th className="py-2.5 px-4 text-right">Disc.</th>}
                    {!isDepotUser && <th className="py-2.5 px-4 text-right">Total</th>}
                    {!isDepotUser && hasFreightAllocation && (
                      <th className="py-2.5 px-4 text-right">Allocated Freight</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {(invoice.items || []).map((item, idx) => (
                    <tr key={idx} className="hover:bg-surface transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-ink">{item.productName}</div>
                        <div className="text-[11px] font-mono text-muted mt-0.5">
                          SKU: {item.productSku} · Brand: {item.brand}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {item.allocatedSerials && item.allocatedSerials.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {item.allocatedSerials.map((sn) => (
                              <span
                                key={sn}
                                className="px-1.5 py-0.5 rounded bg-primary-soft border border-primary/15 text-primary font-mono text-[10px] font-semibold"
                              >
                                {sn}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[10px] text-muted italic">Non-serialized</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-ink">
                        {fmt(item.quantity, item.unit)}
                      </td>
                      {!isDepotUser && (
                        <td className="py-3 px-4 text-right font-mono text-ink-secondary">
                          {formatMoney(item.unitPrice, invoice.currency)}
                        </td>
                      )}
                      {!isDepotUser && hasLineDiscount && (
                        <td className="py-3 px-4 text-right font-mono text-ink-secondary">
                          {item.discountPercent ? `${item.discountPercent}%` : '—'}
                        </td>
                      )}
                      {!isDepotUser && (
                        <td className="py-3 px-4 text-right font-mono text-ink-secondary">
                          {formatMoney(item.totalPrice, invoice.currency)}
                        </td>
                      )}
                      {!isDepotUser && hasFreightAllocation && (
                        <td className="py-3 px-4 text-right font-mono text-ink-secondary">
                          {item.allocatedFreight ? formatMoney(item.allocatedFreight, invoice.currency) : '—'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-line-soft">
              {(invoice.items || []).map((item, idx) => (
                <div key={idx} className="p-4 space-y-2 text-xs">
                  <div className="font-semibold text-ink text-sm">{item.productName}</div>
                  <div className="text-[11px] font-mono text-muted">
                    SKU: {item.productSku} · Brand: {item.brand}
                  </div>
                  {item.allocatedSerials && item.allocatedSerials.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {item.allocatedSerials.map((sn) => (
                        <span
                          key={sn}
                          className="px-1.5 py-0.5 rounded bg-primary-soft border border-primary/15 text-primary font-mono text-[10px] font-semibold"
                        >
                          {sn}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[10px] text-muted italic">Non-serialized</span>
                  )}
                  <div className="flex items-center justify-between pt-1.5 border-t border-line-soft">
                    <span className="text-muted">
                      Qty <span className="font-mono font-bold text-ink">{fmt(item.quantity, item.unit)}</span>
                      {!isDepotUser && <> × {formatMoney(item.unitPrice, invoice.currency)}</>}
                    </span>
                    {!isDepotUser && (
                      <span className="font-mono font-bold text-ink">{formatMoney(item.totalPrice, invoice.currency)}</span>
                    )}
                  </div>
                  {!isDepotUser && hasFreightAllocation && (
                    <div className="flex items-center justify-between text-muted">
                      <span>Allocated Freight</span>
                      <span className="font-mono text-ink-secondary">
                        {item.allocatedFreight ? formatMoney(item.allocatedFreight, invoice.currency) : '—'}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {!isDepotUser && (
              <div className="p-4 bg-surface border-t border-line-soft flex flex-col items-end space-y-1.5 text-xs font-mono">
                <div className="flex justify-between w-full sm:w-64 text-ink-secondary">
                  <span>Subtotal:</span>
                  <span className="text-ink font-medium">{formatMoney(invoice.subtotal, invoice.currency)}</span>
                </div>
                {invoice.discountAmount > 0 && (
                  <div className="flex justify-between w-full sm:w-64 text-emerald-700">
                    <span>Discount:</span>
                    <span>-{formatMoney(invoice.discountAmount, invoice.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between w-full sm:w-64 text-ink-secondary">
                  <span>{taxLabel((invoice.items || []).map((i: any) => Number(i.taxRate) || 0))}</span>
                  <span className="text-ink">{formatMoney(invoice.taxAmount, invoice.currency)}</span>
                </div>
                <div className="flex justify-between w-full sm:w-64 text-ink-secondary items-center">
                  <span className="flex items-center gap-1.5">
                    Shipping / Freight:
                    {invoice.freightIsManualOverride && <Badge tone="warning">Manual Override</Badge>}
                  </span>
                  <span className="text-ink">{formatMoney(invoice.shippingCost, invoice.currency)}</span>
                </div>
                {(invoice.otherCharges || 0) > 0 && (
                  <div className="flex justify-between w-full sm:w-64 text-ink-secondary">
                    <span>Additional Charges:</span>
                    <span className="text-ink">{formatMoney(invoice.otherCharges, invoice.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between w-full sm:w-64 pt-2 border-t border-line text-sm font-bold text-ink">
                  <span>Grand Total ({invoice.currency || 'USD'}):</span>
                  <span className="text-primary font-bold">{formatMoney(invoice.grandTotal, invoice.currency)}</span>
                </div>
              </div>
            )}
          </Card>

          {/* Documents Attachment Card */}
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
                Cloudinary Documents ({documents.length})
              </h3>
              <button onClick={() => setIsUploadModalOpen(true)} className="text-xs text-primary font-medium hover:underline min-h-[44px] px-1 md:min-h-0">
                + Upload Attachment
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {documents.length === 0 ? (
                <p className="text-xs text-muted italic col-span-2">No documents attached yet.</p>
              ) : (
                documents.map((doc) => (
                  <a
                    key={doc.id}
                    href={`/api/documents/${doc.id}/file`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-md border border-line bg-surface hover:bg-surface flex items-center justify-between group transition-colors"
                  >
                    <div>
                      <div className="text-xs font-semibold text-ink group-hover:text-primary">{doc.title}</div>
                      <span className="text-[10px] text-muted font-mono">{doc.category}</span>
                    </div>
                    <ExternalLink className="h-3.5 w-3.5 text-muted group-hover:text-primary shrink-0" />
                  </a>
                ))
              )}
            </div>
          </Card>
        </div>

        {/* Sidebar Info */}
        <div className="space-y-6">
          {!isDepotUser && !isDraft && (
            <EmailHistory documentType="TAX_INVOICE" documentId={invoice.id} refreshKey={emailRefresh} canSend={canWrite} onChanged={() => loadData()} />
          )}
          <Card className="p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Customer Profile</h3>
            <div>
              <h4 className="text-sm font-bold text-ink">{invoice.customerCompany || invoice.customerName}</h4>
              <p className="text-xs text-muted mt-0.5">{invoice.customerName}</p>
              <p className="text-xs text-muted">{invoice.customerEmail}</p>
            </div>
            <div className="pt-3 border-t border-line-soft space-y-2 text-xs text-ink-secondary">
              <div>
                <span className="font-semibold text-ink-secondary block mb-0.5">Shipping Address:</span>
                <span className="text-[11px] leading-relaxed text-muted">{invoice.shippingAddress}</span>
              </div>
            </div>
          </Card>

          {!isDraft && invoice.documentStatus !== 'CANCELLED' && (
            <ShipmentDetailsCard invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} canEdit={hasPermission(currentUser.role, 'invoices.shipment_details')} canDeleteDocuments={hasPermission(currentUser.role, 'documents.delete')} onSaved={() => loadData()} />
          )}
          {!isDraft && invoice.documentStatus !== 'CANCELLED' && hasPermission(currentUser.role, 'documents.read') && (
            <ShipmentDocuments invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} canUpload={hasPermission(currentUser.role, 'documents.write')} onChanged={() => loadData()} />
          )}
          {!isDraft && hasPermission(currentUser.role, 'products.view_cost') && (
            <CostSalesSheetCard invoiceId={invoice.id} invoiceNumber={invoice.invoiceNumber} />
          )}
          <Card className="p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Commercial Terms</h3>
              {canEditDraft && (
                <Button size="sm" variant="outline" onClick={() => setEditorOpen(true)}>Edit</Button>
              )}
            </div>
            <div className="space-y-2 text-ink-secondary" data-testid="invoice-terms">
              <div className="flex justify-between gap-3"><span>Payment Terms:</span><span className="text-ink font-medium text-right">{invoice.paymentTerms || 'Not specified'}</span></div>
              <div className="flex justify-between gap-3"><span>Payment Method:</span><span className="text-ink font-medium text-right">{invoice.paymentMethod || 'Not specified'}</span></div>
              <div className="flex justify-between gap-3"><span>Incoterms:</span><span className="text-ink font-medium text-right">{incotermLine(invoice.incoterm, invoice.incotermPlace) || 'Not specified'}</span></div>
              {printableDelivery(invoice.deliveryTerms) && <div className="flex justify-between gap-3"><span>Delivery note:</span><span className="text-ink font-medium text-right">{printableDelivery(invoice.deliveryTerms)}</span></div>}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Fulfilment Depot Hub</h3>
            <div>
              <h4 className="text-sm font-bold text-ink">{invoice.depotName || 'Depot'}</h4>
              <p className="text-xs text-muted mt-0.5">Responsible for physical warehouse dispatch</p>
            </div>
          </Card>

          {!isDepotUser && ((invoice.chargeableWeightKg || 0) > 0 || canAllocateFreight) && (
            <Card className="p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-1.5">
                  <Scale className="h-3.5 w-3.5 text-muted" /> Freight Breakdown
                </h3>
                {invoice.freightIsManualOverride && <Badge tone="warning">Manual Override</Badge>}
              </div>
              {(invoice.chargeableWeightKg || 0) > 0 && (
                <div className="space-y-2 text-ink-secondary">
                  <div className="flex justify-between">
                    <span>Actual Weight:</span>
                    <span className="text-ink font-mono">{(invoice.actualWeightKg || 0).toFixed(2)} kg</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Volumetric Weight:</span>
                    <span className="text-ink font-mono">{(invoice.volumetricWeightKg || 0).toFixed(2)} kg</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Chargeable Weight:</span>
                    <span className="text-ink font-mono font-semibold">{(invoice.chargeableWeightKg || 0).toFixed(2)} kg</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Freight Rate:</span>
                    <span className="text-ink font-mono">{formatMoney(invoice.freightRatePerKg || 0, invoice.currency)} / kg</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Freight Charge:</span>
                    <span className="text-ink font-mono">{formatMoney(invoice.freightCharge || 0, invoice.currency)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Additional Shipping Charges:</span>
                    <span className="text-ink font-mono">{formatMoney(invoice.additionalFreightCharges || 0, invoice.currency)}</span>
                  </div>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-line-soft font-semibold">
                <span className="text-ink">Total Freight:</span>
                <span className="text-primary font-mono">{formatMoney(invoice.shippingCost, invoice.currency)}</span>
              </div>
              <div className="flex flex-col gap-2 pt-1">
                {isDraft && canWrite && !isClosedInvoice && (
                  <Button
                    variant="outline"
                    size="sm"
                    iconLeft={<Scale className="h-3.5 w-3.5 text-primary" />}
                    onClick={() => setIsFreightEditOpen(true)}
                  >
                    Recalculate Freight
                  </Button>
                )}
                {canAllocateFreight && (
                  <Button
                    variant="outline"
                    size="sm"
                    iconLeft={<PieChart className="h-3.5 w-3.5 text-primary" />}
                    onClick={() => setIsAllocateModalOpen(true)}
                  >
                    Allocate Freight to Products
                  </Button>
                )}
              </div>
            </Card>
          )}

          {shipment && (
            <Card className="p-5 space-y-3 border-primary/20 bg-primary-soft/30">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-primary">Shipment Dispatched</span>
                <StatusBadge status={shipment.status} />
              </div>
              <div className="space-y-1.5 text-xs text-ink-secondary font-mono">
                <div className="flex justify-between">
                  <span>Courier:</span>
                  <span className="font-semibold text-ink">{(shipment as any).carrierName || shipment.courier.replace('_', ' ')}</span>
                </div>
                <div className="flex justify-between">
                  <span>AWB Number:</span>
                  <span className="font-bold text-primary">{shipment.airwayBillNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span>Dispatched:</span>
                  <span className="font-semibold text-ink">{new Date((shipment as any).dispatchedAt || (shipment as any).createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                </div>
                {(shipment as any).remarks && (
                  <div className="flex justify-between gap-3">
                    <span className="shrink-0">Remarks:</span>
                    <span className="font-semibold text-ink text-right">{(shipment as any).remarks}</span>
                  </div>
                )}
              </div>
              <a
                href={shipment.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-1.5 mt-2 py-1.5 rounded-md bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700"
              >
                Track Shipment <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Card>
          )}
        </div>
      </div>

      {/* Printable Modal */}
      {isPrintModalOpen && invoice && (
        <PrintableDocumentModal
          isOpen={true}
          onClose={() => setIsPrintModalOpen(false)}
          documentType="TAX_INVOICE"
          data={invoice}
        />
      )}

      {/* Cloudinary Upload Modal */}
      {isUploadModalOpen && invoice && (
        <CloudinaryUploadModal
          isOpen={true}
          onClose={() => setIsUploadModalOpen(false)}
          defaultEntityType="INVOICE"
          defaultEntityId={invoice.id}
          defaultEntityLabel={invoice.invoiceNumber}
          onUploaded={() => loadData()}
        />
      )}

      {canEditDraft && (
        <DraftInvoiceEditor
          invoice={invoice}
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          onSaved={(_inv, changes) => {
            toast({ title: 'Draft invoice saved', description: changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'} recorded in the audit log.` : undefined, variant: 'success' });
            loadData();
          }}
        />
      )}

      <Modal
        open={reissueOpen}
        onClose={() => !isReissuing && setReissueOpen(false)}
        title={`Correct ${invoice.invoiceNumber}?`}
        description="An issued invoice is never changed in place."
        footer={
          <>
            <Button variant="outline" onClick={() => setReissueOpen(false)} disabled={isReissuing}>Keep as is</Button>
            <Button variant="destructive" onClick={handleReissue} loading={isReissuing} disabled={reissueReason.trim().length < 3}>Cancel &amp; create draft</Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <ul className="list-disc space-y-1 pl-5 text-xs text-ink-secondary">
            <li><span className="font-mono">{invoice.invoiceNumber}</span> is cancelled and kept on record with its number. The depot stops working on it and any picked serials are released.</li>
            <li>A new draft copy opens for your corrections. It gets a new invoice number when you issue it.</li>
            {invoice.proformaNumber && <li>Proforma <span className="font-mono">{invoice.proformaNumber}</span> will point to the new invoice.</li>}
          </ul>
          <Textarea label="Reason for the correction" required value={reissueReason} onChange={(e) => setReissueReason(e.target.value)} rows={3} placeholder="e.g. Customer changed the quantity before dispatch" />
          {reissueError && <div className="p-3 text-xs text-danger bg-danger-soft rounded-md">{reissueError}</div>}
        </div>
      </Modal>

      {isEmailOpen && (
        <SendEmailModal
          open
          onClose={() => setIsEmailOpen(false)}
          documentType="TAX_INVOICE"
          documentId={invoice.id}
          onDelivered={() => { setEmailRefresh((n) => n + 1); loadData(); }}
        />
      )}

      {/* Issue confirmation */}
      <Modal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        title={issuedNumber ? 'Tax invoice issued' : 'Issue Tax Invoice?'}
        footer={
          issuedNumber ? (
            <>
              <Button variant="outline" onClick={() => setIssueOpen(false)}>View Invoice</Button>
              <Button variant="outline" iconLeft={<Download className="h-3.5 w-3.5" />} onClick={downloadPdf}>Download PDF</Button>
              <Button iconLeft={<Mail className="h-3.5 w-3.5" />} onClick={() => { setIssueOpen(false); setIsEmailOpen(true); }}>Send Email</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setIssueOpen(false)} disabled={isIssuing}>Cancel</Button>
              <Button onClick={handleIssue} loading={isIssuing}>Issue Invoice</Button>
            </>
          )
        }
      >
        {issuedNumber ? (
          <div className="flex flex-col items-center text-center gap-2 py-4">
            <CheckCircle2 className="h-10 w-10 text-success" />
            <p className="text-sm font-semibold text-ink">Tax Invoice <span className="font-mono">{issuedNumber}</span> issued successfully.</p>
            <p className="text-xs text-muted">The order is now in the {invoice.depotName} fulfilment queue.</p>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <dl className="rounded-lg border border-line divide-y divide-line-soft">
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Invoice</dt><dd className="text-ink">Next number in the invoice sequence</dd></div>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Customer</dt><dd className="font-semibold text-ink text-right">{invoice.customerCompany}</dd></div>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Products</dt><dd className="text-ink">{invoice.items?.length || 0} line items</dd></div>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Depot</dt><dd className="text-ink">{invoice.depotName}</dd></div>
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Subtotal</dt><dd className="font-mono text-ink">{formatMoney(invoice.subtotal, invoice.currency)}</dd></div>
              {invoice.discountAmount > 0 && <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Discount</dt><dd className="font-mono text-ink">-{formatMoney(invoice.discountAmount, invoice.currency)}</dd></div>}
              <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">VAT</dt><dd className="font-mono text-ink">{formatMoney(invoice.taxAmount, invoice.currency)}</dd></div>
              {invoice.shippingCost > 0 && <div className="flex justify-between px-3.5 py-2.5"><dt className="text-muted">Freight</dt><dd className="font-mono text-ink">{formatMoney(invoice.shippingCost, invoice.currency)}</dd></div>}
              <div className="flex justify-between px-3.5 py-2.5 bg-surface-muted/40"><dt className="font-semibold text-ink">Total</dt><dd className="font-mono font-bold text-primary">{formatMoney(invoice.grandTotal, invoice.currency)}</dd></div>
            </dl>
            <p className="text-xs text-muted">Issuing checks stock at {invoice.depotName}, assigns the invoice number, adds the amount to the customer balance and sends the order to the depot. After that the invoice is final: corrections go through Cancel &amp; Reissue.</p>
            {issueError && (
              <div className="p-3 text-xs text-danger bg-danger-soft rounded-md space-y-2">
                <div className="flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{issueError}</div>
                {issueStock.some((s) => s.short) && (
                  <Button size="sm" variant="outline" onClick={() => { setIssueOpen(false); setEditorOpen(true); }}>Edit Invoice</Button>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Record payment */}
      <Modal
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        title="Record Payment"
        description={`${invoice.invoiceNumber} · ${formatMoney(invoice.grandTotal, invoice.currency)}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setPaymentOpen(false)} disabled={isSavingPayment}>Cancel</Button>
            <Button onClick={handleSavePayment} loading={isSavingPayment} disabled={paymentChoice === invoice.paymentStatus}>Save</Button>
          </>
        }
      >
        <div className="space-y-2">
          {(['PAID', 'PARTIALLY_PAID', 'UNPAID'] as const).map((v) => (
            <label key={v} className={`flex items-center gap-3 rounded-lg border px-3.5 py-3 cursor-pointer text-sm ${paymentChoice === v ? 'border-primary bg-primary-soft' : 'border-line'}`}>
              <input type="radio" name="payment" checked={paymentChoice === v} onChange={() => setPaymentChoice(v)} />
              <span className="text-ink">{v === 'PAID' ? 'Paid in full' : v === 'PARTIALLY_PAID' ? 'Partially paid' : 'Unpaid'}</span>
            </label>
          ))}
          <p className="text-xs text-muted pt-1">Current: {invoice.paymentStatus.replace('_', ' ').toLowerCase()}. The customer balance is recalculated automatically.</p>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDeleteDraft}
        title="Delete this draft invoice?"
        description={`The draft was never issued, so no invoice number is lost.${invoice.proformaNumber ? ` Proforma ${invoice.proformaNumber} goes back to Confirmed and can be converted again.` : ''} This cannot be undone.`}
        confirmLabel="Delete Draft"
        destructive
        loading={isDeleting}
      />

      {/* Cancel Invoice Confirmation */}
      <ConfirmDialog
        open={isCancelModalOpen}
        onClose={() => setIsCancelModalOpen(false)}
        onConfirm={async () => {
          if (!invoice) return;
          setIsCancelling(true);
          try {
            const res = await fetch(`/api/invoices/${invoice.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fulfilmentStatus: 'CANCELLED' }),
            });
            if (!res.ok) {
              const d = await res.json().catch(() => ({}));
              throw new Error(d.error || 'Failed to cancel invoice');
            }
            toast({ title: 'Invoice cancelled and stock restored to depot', variant: 'success' });
            setIsCancelModalOpen(false);
            loadData();
          } catch (err: any) {
            toast({ title: err.message || 'Could not cancel invoice', variant: 'error' });
          } finally {
            setIsCancelling(false);
          }
        }}
        title={`Cancel Invoice ${invoice?.invoiceNumber}?`}
        description="This will cancel the invoice, restore allocated inventory units back to the depot, and release all reserved serial numbers."
        confirmLabel="Cancel Invoice"
        destructive
        loading={isCancelling}
      />

      {/* Packing Modal */}
      {isPackingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in overflow-y-auto">
          <div className="relative w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain max-w-lg rounded-xl border border-line bg-white shadow-2xl p-4 sm:p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-line-soft">
              <h3 className="text-sm font-bold text-ink">Record Package & Box Specs</h3>
              <button onClick={() => setIsPackingModalOpen(false)} className="text-muted hover:text-ink-secondary">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handlePackSubmit} className="flex flex-col gap-3 text-xs text-ink-secondary">
              <Input label="Packed By Operator" required value={packedBy} onChange={(e) => setPackedBy(e.target.value)} />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Box Count" type="number" min={1} value={boxCount} onChange={(e) => setBoxCount(Number(e.target.value))} />
                <Input label="Total Weight (kg)" type="number" step="0.1" value={totalWeight} onChange={(e) => setTotalWeight(Number(e.target.value))} />
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-line-soft">
                <Button type="button" variant="outline" onClick={() => setIsPackingModalOpen(false)}>Cancel</Button>
                <Button type="submit" loading={isPacking}>Confirm Packing Complete</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Shipping Modal */}
      {isShippingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in overflow-y-auto">
          <div className="relative w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain max-w-lg rounded-xl border border-line bg-white shadow-2xl p-4 sm:p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-line-soft">
              <h3 className="text-sm font-bold text-ink">Dispatch Order & Attach Airway Bill</h3>
              <button onClick={() => setIsShippingModalOpen(false)} className="text-muted hover:text-ink-secondary">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleShipSubmit} className="flex flex-col gap-3 text-xs text-ink-secondary">
              <div>
                <label className="block text-xs font-semibold text-ink-secondary mb-1">Carrier / Courier</label>
                <select
                  value={carriers.length ? carrierId : courier}
                  onChange={(e) => (carriers.length ? setCarrierId(e.target.value) : setCourier(e.target.value as Shipment['courier']))}
                  className="w-full rounded-md border border-line bg-white px-3 py-1.5 text-xs text-ink"
                >
                  {carriers.length
                    ? carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)
                    : (<>
                        <option value="DHL_EXPRESS">DHL Express Worldwide</option>
                        <option value="FEDEX_INTERNATIONAL">FedEx International Priority</option>
                        <option value="ARAMEX">Aramex Global Priority</option>
                        <option value="EMIRATES_SKYCARGO">Emirates SkyCargo Freight</option>
                      </>)}
                </select>
              </div>
              <Input label="Airway Bill (AWB) Number *" required value={awbNumber} onChange={(e) => setAwbNumber(e.target.value)} />
              <Input label="Tracking URL (Optional)" value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} />
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-line-soft">
                <Button type="button" variant="outline" onClick={() => setIsShippingModalOpen(false)}>Cancel</Button>
                <Button type="submit" loading={isShipping}>Dispatch Shipment</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Recalculate Freight Drawer */}
      <Drawer
        open={isFreightEditOpen}
        onClose={() => setIsFreightEditOpen(false)}
        title="Recalculate Freight"
        description="Adjust freight rate, additional charges, or apply a manual override."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setIsFreightEditOpen(false)} disabled={isSavingFreight}>
              Cancel
            </Button>
            <Button onClick={handleSaveFreight} loading={isSavingFreight}>
              Save Freight
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <FreightSummaryPanel
            compact
            actualWeightKg={freightActualWeightKg}
            volumetricWeightKg={freightVolumetricWeightKg}
            volumetricDivisor={invoice.freightVolumetricDivisor || 0}
            freightRatePerKg={freightRatePerKg}
            onFreightRateChange={setFreightRatePerKg}
            additionalFreightCharges={additionalFreightCharges}
            onAdditionalChargesChange={setAdditionalFreightCharges}
            isManualOverride={isFreightManualOverride}
            onManualOverrideChange={setIsFreightManualOverride}
            manualTotalFreight={manualTotalFreight}
            onManualTotalFreightChange={setManualTotalFreight}
          />
          <p className="text-[11px] text-muted">
            Actual/Volumetric Weight were set when this invoice was created or last packed. To correct them
            (e.g. after weighing the package), edit the values above before saving.
          </p>
        </div>
      </Drawer>

      {isAllocateModalOpen && (
        <FreightAllocationModal
          isOpen={isAllocateModalOpen}
          onClose={() => setIsAllocateModalOpen(false)}
          documentLabel={invoice.invoiceNumber}
          totalFreight={invoice.shippingCost}
          isSaving={isSavingAllocation}
          items={(invoice.items || []).map(
            (it): FreightAllocationItem => ({
              id: it.id,
              label: it.productName,
              sku: it.productSku,
              quantity: it.quantity,
              unitWeightKg: it.unitWeightKg || 0,
              totalPrice: it.totalPrice,
              allocatedFreight: it.allocatedFreight,
            })
          )}
          onSave={async (method: FreightAllocationMethod, allocations) => {
            setIsSavingAllocation(true);
            try {
              const res = await fetch(`/api/invoices/${invoice.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  freightAllocation: {
                    method,
                    allocations: allocations.map((a) => ({ itemId: a.id, allocatedFreight: a.allocatedFreight })),
                  },
                }),
              });
              if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.error || 'Failed to save freight allocation');
              }
              toast({ title: 'Freight allocation saved', variant: 'success' });
              setIsAllocateModalOpen(false);
              loadData();
            } catch (err: any) {
              toast({ title: err.message || 'Could not save allocation', variant: 'error' });
            } finally {
              setIsSavingAllocation(false);
            }
          }}
        />
      )}
    </div>
  );
}
