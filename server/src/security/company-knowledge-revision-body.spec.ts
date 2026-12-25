import {
  COMPANY_KNOWLEDGE_REVISION_BODY_LIMIT,
  isCompanyKnowledgeRevisionJson,
} from './http-security';

const request = (
  method: string,
  url: string,
  contentType: string | undefined = 'application/json',
) => ({ method, url, headers: { 'content-type': contentType } });

describe('Company Knowledge revision body limit', () => {
  it('allows larger JSON only for saving a revision', () => {
    expect(COMPANY_KNOWLEDGE_REVISION_BODY_LIMIT).toBe(4 * 1024 * 1024);
    expect(
      isCompanyKnowledgeRevisionJson(
        request('POST', '/company-knowledge/versions/12/revisions'),
      ),
    ).toBe(true);
    expect(
      isCompanyKnowledgeRevisionJson(
        request(
          'POST',
          '/company-knowledge/versions/12/revisions/?x=1',
          'application/json; charset=utf-8',
        ),
      ),
    ).toBe(true);
  });

  it.each([
    ['another route', request('POST', '/tickets')],
    [
      'a nested path',
      request('POST', '/company-knowledge/versions/12/revisions/3'),
    ],
    [
      'a non-numeric version',
      request('POST', '/company-knowledge/versions/x/revisions'),
    ],
    [
      'another method',
      request('PUT', '/company-knowledge/versions/12/revisions'),
    ],
    [
      'a non-JSON body',
      request('POST', '/company-knowledge/versions/12/revisions', 'text/plain'),
    ],
    [
      'a missing content type',
      {
        method: 'POST',
        url: '/company-knowledge/versions/12/revisions',
        headers: {},
      },
    ],
  ])('keeps the general limit for %s', (_label, candidate) => {
    expect(isCompanyKnowledgeRevisionJson(candidate)).toBe(false);
  });
});
