import { describe, expect, it } from 'vitest';
import { arnifiDetail, flightObjects, flightPayload, flightRows, liveImageOf } from './flight';

/** A page as Next.js streams it: the payload split over several push() chunks, each a JS string literal. */
function page(payload: string, h1: string, chunks = 3) {
  const size = Math.ceil(payload.length / chunks);
  const parts = Array.from({ length: chunks }, (_, i) => payload.slice(i * size, (i + 1) * size));
  return `<html><body><h1 class="MuiTypography-h1">${h1}</h1>${parts.map((p) => `<script>self.__next_f.push([1,${JSON.stringify(p)}])</script>`).join('')}</body></html>`;
}

const S3 = 'https://arnifi-be-prod-assets.s3.ap-south-1.amazonaws.com';

describe('arnifi.com page data', () => {
  it('joins the pushed chunks and finds objects across them, braces inside strings included', () => {
    const buf = flightPayload(page('0:{"service":{"slug":"a","note":"has } and { in it","banner":"x"}}\n', 'A'));
    expect(flightObjects(buf, 'service')).toEqual([{ slug: 'a', note: 'has } and { in it', banner: 'x' }]);
  });

  it('a service page: the record with the page slug carries its banner', () => {
    const html = page(`4:{"service":{"slug":"other","banner":"${S3}/other_0123456789.jpg"}}\n5:{"service":{"slug":"dafza-freezone-liquidation-(legacy-structure)","banner":"${S3}/03_dafza_freezone_liquidation_legacy_structure_4b215766ee.jpg"}}\n`, 'DAFZA');
    expect(liveImageOf(html, arnifiDetail('https://arnifi.com/services/liquidation/dafza-freezone-liquidation-(legacy-structure)')!))
      .toBe(`${S3}/03_dafza_freezone_liquidation_legacy_structure_4b215766ee.jpg`);
  });

  it('a product page: the banner is a chain of references, followed to the original upload (not a resized copy)', () => {
    const payload = [
      '0:["$","$L9",null,{"buildId":"x"}]',
      `6c:{"name":"02_dubai-mainland-license-standard-professional-activity.jpg","formats":{"large":{"url":"${S3}/large_02_dubai_mainland_license_standard_professional_activity_254e1d5cd9.jpg"}},"url":"${S3}/02_dubai_mainland_license_standard_professional_activity_254e1d5cd9.jpg"}`,
      '6b:{"id":13822,"attributes":"$6c"}',
      '6a:["$6b"]',
      '69:{"data":"$6a"}',
      '68:{"id":112,"heading":"Dubai - Mainland License (Standard Professional Activity)","SliderImages":"$69"}',
      '70:{"productName":"Dubai - Mainland License (Standard Professional Activity)","productBanner":"$68"}',
      '',
    ].join('\n');
    const html = page(payload, 'Dubai - Mainland License (Standard Professional Activity)');
    const at = arnifiDetail('https://arnifi.com/product-details/licence/dubai-mainland/dubai-mainland-license-(standard-professional-activity)')!;
    expect(at).toEqual({ kind: 'product', slug: 'dubai-mainland-license-(standard-professional-activity)' });
    expect(liveImageOf(html, at)).toBe(`${S3}/02_dubai_mainland_license_standard_professional_activity_254e1d5cd9.jpg`);
  });

  it('several product banners on one page (related products): the one whose heading is the <h1> wins', () => {
    const payload = [
      `21:{"url":"${S3}/related_aaaaaaaaaa.jpg"}`, '20:{"heading":"Something else","SliderImages":{"data":[{"attributes":"$21"}]}}',
      `31:{"url":"${S3}/19_difc_category_4_license_e41daee830.jpg"}`, '30:{"heading":"DIFC Category 4 License","SliderImages":{"data":[{"attributes":"$31"}]}}',
      '40:{"a":{"productBanner":"$20"},"b":{"productBanner":"$30"}}', '',
    ].join('\n');
    const html = page(payload, 'DIFC Category 4 License');
    expect(liveImageOf(html, arnifiDetail('arnifi.com/product-details/licence/difc/difc-category-4-license')!)).toBe(`${S3}/19_difc_category_4_license_e41daee830.jpg`);
  });

  it('rows are read on demand, and a page without data gives nothing', () => {
    const rows = flightRows('1:{"a":1}\n2:["x"]\n');
    expect(rows.get('2')).toEqual(['x']);
    expect(rows.get('9')).toBeUndefined();
    expect(liveImageOf('<html><h1>x</h1></html>', { kind: 'product', slug: 'x' })).toBeNull();
  });

  it('only product and service detail pages on arnifi.com count', () => {
    expect(arnifiDetail('https://arnifi.com/services/visa-service/dmcc-employment-visa-inside-uae')).toEqual({ kind: 'service', slug: 'dmcc-employment-visa-inside-uae' });
    expect(arnifiDetail('https://arnifi.com/services/post-setup-compliance')).toBeNull();
    expect(arnifiDetail('https://arnifi.com/product-listing?productType=licence')).toBeNull();
    expect(arnifiDetail('https://arnifi.com/business-guides/uae-business-guide-vat')).toBeNull();
    expect(arnifiDetail('https://example.com/product-details/a/b/c')).toBeNull();
  });
});
