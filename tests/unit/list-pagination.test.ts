import { describe, expect, it } from 'vitest';
import { appendUniqueById, readListPageMetadata } from '../../src/apps/web/shared/list-pagination';

describe('list page metadata', () => {
  it('uses the server next offset and total count', () => {
    const metadata=readListPageMetadata(new Headers({'X-Total-Count':'205','X-Next-Offset':'100'}));
    expect(metadata).toEqual({total:205,nextOffset:100});
  });

  it('treats a missing next offset as the last page', () => {
    const metadata=readListPageMetadata(new Headers({'X-Total-Count':'4'}));
    expect(metadata).toEqual({total:4,nextOffset:null});
  });

  it('rejects malformed pagination headers instead of inventing offsets', () => {
    const metadata=readListPageMetadata(new Headers({'X-Total-Count':'NaN','X-Next-Offset':'-1'}));
    expect(metadata).toEqual({total:null,nextOffset:null});
  });

  it('appends rows once by stable record id', () => {
    const existing=[{id:'a',value:1},{id:'b',value:2}];
    const result=appendUniqueById(existing,[{id:'b',value:20},{id:'c',value:3}]);
    expect(result).toEqual([{id:'a',value:1},{id:'b',value:2},{id:'c',value:3}]);
  });
});
