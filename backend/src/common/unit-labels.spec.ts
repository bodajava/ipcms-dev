import { quantityWithUnit, unitLabel } from './unit-labels';

describe('unit labels', () => {
  it('prints Arabic units with Arabic-Indic digits', () => {
    expect(quantityWithUnit(1.5, 'LITRE', 'ar')).toBe('١٫٥ لتر');
    expect(quantityWithUnit('2', 'KILOGRAM', 'ar')).toBe('٢ كجم');
  });

  it('prints English units', () => {
    expect(quantityWithUnit({ toString: () => '2.25' }, 'KILOGRAM', 'en')).toBe(
      '2.25 kg',
    );
  });

  it('falls back to the code for an unknown unit', () => {
    expect(unitLabel('DRUM', 'ar')).toBe('DRUM');
  });
});
