import { readSearch } from './search';

const fill = (text: string) => text.replace('$env', '(prod|staging)').replace('$name', 'web');

describe('readSearch', () => {
  it.each([
    ['env:prod', ['env=~"(?i)(prod)"']],
    ['-team:payments', ['team!~"(?i)(payments)"']],
    ['service:(web-* OR api)', ['service=~"(?i)(web-.*|api)"']],
    ['service:"my app" AND env:prod', ['service=~"(?i)(my app)"', 'env=~"(?i)(prod)"']],
    ['service.name:web', ['service_name=~"(?i)(web)"']],
    ['service:a.b', ['service=~"(?i)(a\\\\.b)"']],
    ['env:$env', ['env=~"(?i)((prod|staging))"']],
    ['checkout', ['slo_name=~"(?i).*checkout.*"']],
    ['-"slow api"', ['slo_name!~"(?i).*slow api.*"']],
    ['', []],
    ['*', []],
  ])('reads %s', (search, matchers) => {
    expect(readSearch(search, fill)).toEqual({ matchers, unknown: [] });
  });

  it('reports an OR between terms, which the matchers cannot express', () => {
    expect(readSearch('env:prod OR team:web', fill).unknown).toEqual(['OR']);
    expect(readSearch('NOT env:prod', fill).unknown).toEqual(['NOT']);
  });
});
