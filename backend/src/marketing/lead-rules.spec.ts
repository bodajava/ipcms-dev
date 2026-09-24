import { LeadStatus } from '../../generated/prisma/enums';
import { LEAD_TRANSITIONS, normalizePhone, stageStamps } from './lead-rules';

/**
 * The pipeline's pure rules: phone matching for duplicate warnings, the
 * manual transition map, and the stage stamps the funnel counts.
 */
describe('lead rules', () => {
  it('matches the same Egyptian mobile however it is typed', () => {
    const forms = ['+20 100 123 4567', '01001234567', '00201001234567'];
    expect(new Set(forms.map(normalizePhone))).toEqual(new Set(['1001234567']));
  });

  it('reads Arabic-Indic digits typed on an Arabic keyboard', () => {
    expect(normalizePhone('٠١٠٠١٢٣٤٥٦٧')).toBe('1001234567');
  });

  it('never allows WON straight from NEW, or anything out of WON', () => {
    expect(LEAD_TRANSITIONS.NEW).not.toContain(LeadStatus.WON);
    expect(LEAD_TRANSITIONS.WON).toEqual([]);
  });

  it('offers QUOTED to nobody by hand: only a quote moves a lead there', () => {
    for (const targets of Object.values(LEAD_TRANSITIONS)) {
      expect(targets).not.toContain(LeadStatus.QUOTED);
    }
  });

  it('back-fills skipped stages and never moves one already set', () => {
    const earlier = new Date('2026-01-01');
    const now = new Date('2026-02-01');
    expect(
      stageStamps({ contactedAt: earlier }, LeadStatus.QUOTED, now),
    ).toEqual({ qualifiedAt: now, quotedAt: now });
  });

  it('stamps only lostAt when a lead is lost', () => {
    const now = new Date();
    expect(stageStamps({}, LeadStatus.LOST, now)).toEqual({ lostAt: now });
  });
});
