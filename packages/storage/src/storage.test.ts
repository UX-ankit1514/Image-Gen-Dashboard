import { describe, expect, it } from 'vitest';
import { parseListXml } from './index';

describe('listing a folder', () => {
  it('reads keys (XML-escaped) and the token for the next page', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>b</Name><Prefix>ws/a/project/p/</Prefix><KeyCount>2</KeyCount>
      <IsTruncated>true</IsTruncated><Contents><Key>ws/a/project/p/previews/c-v.jpg</Key><Size>1</Size></Contents>
      <Contents><Key>ws/a/project/p/exports/e/Tax &amp; Accounting.zip</Key></Contents><NextContinuationToken>1x&amp;2</NextContinuationToken></ListBucketResult>`;
    expect(parseListXml(xml)).toEqual({ keys: ['ws/a/project/p/previews/c-v.jpg', 'ws/a/project/p/exports/e/Tax & Accounting.zip'], next: '1x&2' });
  });

  it('the last page has no next token, and an empty folder no keys', () => {
    expect(parseListXml('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>k</Key></Contents></ListBucketResult>')).toEqual({ keys: ['k'], next: null });
    expect(parseListXml('<ListBucketResult><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>')).toEqual({ keys: [], next: null });
  });
});
