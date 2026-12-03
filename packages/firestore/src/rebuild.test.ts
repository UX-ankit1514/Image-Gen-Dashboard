import { describe, expect, it } from 'vitest';
import type { CardSource, TextLayer } from '@acs/types';
import { imageKey, keyVariants, liveDesign, matchSources, renamedDesign } from './services/rebuild';

const S3 = 'https://arnifi-be-prod-assets.s3.ap-south-1.amazonaws.com';

function source(p: Partial<CardSource> & { file: string }): CardSource {
  return {
    id: `src_${p.file.replace(/[^a-z0-9]/g, '').slice(0, 20).padEnd(8, '0')}`, origin: 'relight', page: 'uae', folder: '', key: imageKey(p.file), slug: '',
    productId: null, title: 'Old title', kicker: 'Key line', focus: 'center 42%', stack: 'studio', boost: false, layout: {}, suffix: '',
    photoAssetId: 'ast_photo', photoSha: 'a'.repeat(64), photoName: 'photo.jpg', workspaceId: 'arnifi', importedAt: '2026-12-03T00:00:00Z', ...p,
  };
}

describe('the file name the site keeps', () => {
  it('reduces an uploaded file and the served file to the same key', () => {
    expect(imageKey('19_difc-category-4-license.jpg')).toBe('19_difc_category_4_license');
    expect(imageKey(`${S3}/19_difc_category_4_license_e41daee830.jpg`)).toBe('19_difc_category_4_license');
    expect(imageKey(`${S3}/large_19_difc_category_4_license_e41daee830.jpg`)).toBe('19_difc_category_4_license');
    expect(imageKey('03_dafza-freezone-liquidation-(legacy-structure).jpg')).toBe(imageKey(`${S3}/03_dafza_freezone_liquidation_legacy_structure_4b215766ee.jpg`));
  });

  it('a second upload ("_1") and a copy ("Copy_of_") are the same card', () => {
    expect(keyVariants(imageKey(`${S3}/07_ifza_amendment_company_name_change_1_ffa822004d.jpg`))).toContain('07_ifza_amendment_company_name_change');
    expect(keyVariants(imageKey(`${S3}/Copy_of_43_ded_mainland_licence_liquidation_legacy_structure_eb5da77812.jpg`))).toContain('43_ded_mainland_licence_liquidation_legacy_structure');
  });
});

describe('finding the earlier card behind a live image', () => {
  const difc = source({ file: '19_difc-category-4-license.jpg', slug: 'difc-category-4-license' });
  const post = source({ file: '05_tax-filing.jpg', page: 'post', slug: 'tax-filing' });
  const postCard = source({ file: '05_tax-filing.jpg', page: 'post-card', slug: 'tax-filing' });
  const all = [difc, post, postCard];

  it('by the live image when it was read; every source with that file is a candidate (the comparison picks)', () => {
    expect(matchSources(all, `${S3}/19_difc_category_4_license_e41daee830.jpg`, 'anything')).toEqual({ sources: [difc], by: 'live-image' });
    expect(matchSources(all, `${S3}/05_tax_filing_1_0123456789.jpg`, null)?.sources).toEqual([post, postCard]);
  });

  it('a live image that is not an earlier card is not matched by its page link: the site has moved on', () => {
    expect(matchSources(all, `${S3}/Arnifi_ADGM_Category_4_Licence_1ae64534dc.png`, 'difc-category-4-license')).toBeNull();
  });

  it('by the page link only when the page image could not be read', () => {
    expect(matchSources(all, null, 'difc-category-4-license')).toEqual({ sources: [difc], by: 'page-link' });
    expect(matchSources(all, null, 'unknown')).toBeNull();
  });
});

describe('the two designs', () => {
  const s = source({
    file: '11_ireland.jpg', title: 'Ireland Company Formation (Winter Offer)', kicker: 'Fast and efficient setup', stack: 'legacy', boost: true,
    layout: { h1_px: 56.4, bottom: 83, kicker_gap: 17, nowrap: true, suffix_em: 0.6 }, suffix: '(Winter Offer)', focus: '32% 46%',
  });
  const text = (d: ReturnType<typeof liveDesign>, id: string) => d.layers.find((l) => l.id === id) as TextLayer;

  it('the live card is drawn exactly as recorded', () => {
    const d = liveDesign(s);
    expect(text(d, 'headline')).toMatchObject({ text: s.title, fontSize: 56.4, nowrap: true, fontFamily: 'serif', suffix: { text: '(Winter Offer)', em: 0.6 } });
    expect(text(d, 'subheading')).toMatchObject({ text: 'Fast and efficient setup', stackGap: 17 });
  });

  it('the renamed card keeps photo, crop, boost, fonts, key line and position; the heading fits the new words', () => {
    const live = liveDesign(s);
    const d = renamedDesign(s, 'Ireland Company Setup', 'sheet row 7');
    const h = text(d, 'headline');
    expect(h.text).toBe('Ireland Company Setup');
    expect(h.provenance).toEqual({ kind: 'imported', original: 'Ireland Company Setup', ref: 'sheet row 7' });
    expect(h.fontSize).not.toBe(56.4);
    expect(h.nowrap).toBeFalsy();
    expect(h.suffix).toBeFalsy();
    expect(h.y).toBe(text(live, 'headline').y);
    expect(h.fontFamily).toBe('serif');
    expect(text(d, 'subheading').text).toBe('Fast and efficient setup');
    for (const id of ['background', 'gradient', 'logo']) expect(d.layers.find((l) => l.id === id)).toEqual(live.layers.find((l) => l.id === id));
  });
});
