import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * What a job cost to carry out.
 *
 * The model is deliberately narrow and is stated here rather than buried:
 *
 *   cost = materials + labour
 *
 *   materials  each material's quantity × the batch's own unit cost, falling
 *              back to the product's standard cost. Purchase prices move, so
 *              the batch is the truer figure when it has one.
 *   labour     hours actually worked (startedAt → completedAt) × the
 *              technician's hourly rate.
 *
 * Overhead is **not** allocated. How a company spreads vehicles, premises and
 * idle time across jobs is an accounting policy, and inventing an allocation
 * would produce a confident number that means nothing. Margins here are
 * therefore contribution margins, before overhead, and are labelled as such.
 *
 * Any input that is missing makes the result incomplete rather than zero: a
 * product with no cost recorded is unknown, not free, and the caller is told
 * which ones so the figure is never read as authoritative when it is not.
 */

export interface JobCost {
  workOrderId: string;
  reference: string;
  materials: string;
  labour: string;
  total: string;
  hours: number | null;
  /** Names of inputs with no cost on file. Non-empty means the total is a floor. */
  missing: string[];
}

@Injectable()
export class CostingService {
  constructor(private readonly prisma: PrismaService) {}

  async jobCost(workOrderId: string): Promise<JobCost | null> {
    const workOrder = await this.prisma.workOrder.findUnique({
      where: { id: workOrderId },
      include: {
        materials: { include: { batch: { include: { product: true } } } },
        visit: { include: { technician: true } },
      },
    });
    if (!workOrder) return null;

    const missing: string[] = [];

    const materials = workOrder.materials.reduce((sum, m) => {
      const unitCost = m.batch.unitCost ?? m.batch.product.unitCost;
      if (!unitCost) {
        missing.push(m.batch.product.nameEn);
        return sum;
      }
      return sum.add(m.quantity.mul(unitCost));
    }, new Prisma.Decimal(0));

    // Hours come from the job itself, not from an estimate. A job with no
    // start or finish recorded has no labour figure — not zero labour.
    const hours =
      workOrder.startedAt && workOrder.completedAt
        ? (workOrder.completedAt.getTime() - workOrder.startedAt.getTime()) /
          3_600_000
        : null;

    const rate = workOrder.visit.technician?.hourlyRate ?? null;
    let labour = new Prisma.Decimal(0);
    if (hours === null) {
      missing.push('worked hours');
    } else if (!rate) {
      missing.push(
        workOrder.visit.technician
          ? `${workOrder.visit.technician.fullName} hourly rate`
          : 'technician',
      );
    } else {
      labour = new Prisma.Decimal(hours.toFixed(4)).mul(rate);
    }

    return {
      workOrderId: workOrder.id,
      reference: workOrder.reference,
      materials: materials.toString(),
      labour: labour.toString(),
      total: materials.add(labour).toString(),
      hours: hours === null ? null : Number(hours.toFixed(2)),
      missing,
    };
  }

  /**
   * §17 تقرير ربحية العميل — revenue against the cost of serving them.
   *
   * Revenue is what has been invoiced, not what has been collected: an unpaid
   * invoice is still revenue earned, and mixing the two would make
   * profitability move every time someone settles a bill.
   */
  async customerProfitability(customerId: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, code: true },
    });
    if (!customer) return null;

    return {
      customer,
      ...(await this.scopedProfitability(
        { customerId },
        { visit: { site: { customerId } } },
      )),
    };
  }

  async contractProfitability(contractId: string) {
    const contract = await this.prisma.contract.findUnique({
      where: { id: contractId },
      select: {
        id: true,
        reference: true,
        customer: { select: { name: true } },
      },
    });
    if (!contract) return null;
    return {
      subject: {
        id: contract.id,
        code: contract.reference,
        name: contract.customer.name,
      },
      ...(await this.scopedProfitability(
        { contractId },
        { visit: { contractId } },
      )),
    };
  }

  async projectProfitability(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, reference: true, name: true },
    });
    if (!project) return null;
    return {
      subject: { id: project.id, code: project.reference, name: project.name },
      ...(await this.scopedProfitability(
        { projectId },
        { visit: { projectId } },
      )),
    };
  }

  private async scopedProfitability(
    invoiceWhere: Prisma.InvoiceWhereInput,
    workOrderWhere: Prisma.WorkOrderWhereInput,
  ) {
    const invoices = await this.prisma.invoice.findMany({
      where: invoiceWhere,
      select: { subtotal: true },
    });
    // Tax is collected on behalf of the state, so it is not revenue.
    const revenue = invoices.reduce(
      (sum, invoice) => sum.add(invoice.subtotal),
      new Prisma.Decimal(0),
    );
    const workOrders = await this.prisma.workOrder.findMany({
      where: workOrderWhere,
      select: { id: true },
    });
    let cost = new Prisma.Decimal(0);
    const incomplete: string[] = [];
    for (const workOrder of workOrders) {
      const jobCost = await this.jobCost(workOrder.id);
      if (!jobCost) continue;
      cost = cost.add(jobCost.total);
      if (jobCost.missing.length > 0) incomplete.push(jobCost.reference);
    }
    const margin = revenue.sub(cost);
    return {
      revenue: revenue.toString(),
      cost: cost.toString(),
      contributionMargin: margin.toString(),
      marginPercent: revenue.greaterThan(0)
        ? Number(margin.div(revenue).mul(100).toFixed(1))
        : null,
      jobsCosted: workOrders.length,
      jobsWithMissingCosts: incomplete,
    };
  }
}
