import type { CfClient } from '../client';
import type { CfMarketplaceOffering, CfMarketplacePlan } from '../types';
import type { ReportFinding } from '../../report/types';
import { finding, readBoolean, readRelationshipGuid, readString } from './util';

/** Collects service offerings and plans, optionally filtered by offering name. */
export async function collectMarketplace(
  client: CfClient,
  offeringName?: string
): Promise<CfMarketplaceOffering[]> {
  const [offerings, plans] = await Promise.all([
    client.list<Record<string, unknown>>('/v3/service_offerings?per_page=5000'),
    client.list<Record<string, unknown>>('/v3/service_plans?per_page=5000'),
  ]);
  const plansByOffering = new Map<string, CfMarketplacePlan[]>();

  for (const plan of plans) {
    const offeringGuid = readRelationshipGuid(plan, 'service_offering');

    if (!offeringGuid) {
      continue;
    }

    const parsed: CfMarketplacePlan = {
      guid: readString(plan, 'guid') ?? 'unknown',
      name: readString(plan, 'name') ?? 'unnamed',
      visibility: readString(plan, 'visibility'),
      free: readBoolean(plan, 'free'),
    };

    plansByOffering.set(offeringGuid, [...(plansByOffering.get(offeringGuid) ?? []), parsed]);
  }

  const result = offerings.map((offering) => {
    const guid = readString(offering, 'guid');

    return {
      guid,
      name: readString(offering, 'name') ?? 'unnamed',
      description: readString(offering, 'description'),
      plans: (guid ? (plansByOffering.get(guid) ?? []) : []).sort((left, right) =>
        left.name.localeCompare(right.name)
      ),
    };
  });

  const filtered = offeringName
    ? result.filter((offering) => offering.name.toLowerCase() === offeringName.toLowerCase())
    : result;

  return filtered.sort((left, right) => left.name.localeCompare(right.name));
}

/** Analyses whether a requested offering and plan are available. */
export function analyzeMarketplace(
  offerings: CfMarketplaceOffering[],
  options: { offering?: string; env?: string } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];

  if (options.offering) {
    if (offerings.length === 0) {
      findings.push(
        finding('fail', 'cf.marketplace.missing', 'Service offering is not available', {
          cause: `The offering "${options.offering}" is not available in this marketplace.`,
          fix: 'Check the region/subaccount entitlements or choose another offering.',
          evidence: { offering: options.offering },
        })
      );
    } else {
      const offering = offerings[0]!;
      const plans = offering.plans.map((plan) => plan.name);

      findings.push(
        finding('pass', 'cf.marketplace.found', 'Service offering is available', {
          cause: `"${offering.name}" is available with ${plans.length} plan(s).`,
          evidence: { offering: offering.name, plans },
        })
      );

      const trial = offering.plans.filter(
        (plan) => plan.free === true || /lite|trial|free/i.test(plan.name)
      );

      if (options.env === 'prod' && trial.length > 0) {
        findings.push(
          finding('warn', 'cf.marketplace.trial-plan', 'Trial plan in production', {
            cause: `Trial/lite plans are available for ${offering.name}: ${trial
              .map((plan) => plan.name)
              .join(', ')}.`,
            fix: 'Choose a supported production plan.',
            evidence: { plans: trial.map((plan) => plan.name) },
          })
        );
      }
    }
  }

  if (offerings.length === 0 && !options.offering) {
    findings.push(
      finding('info', 'cf.marketplace.empty', 'No service offerings', {
        cause: 'The marketplace returned no service offerings.',
      })
    );
  }

  return findings;
}
