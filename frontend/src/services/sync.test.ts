/**
 * Tests for sync service
 */
import { describe, it, expect, vi } from 'vitest'
import { syncService } from './sync'

describe('syncService', () => {
  describe('refreshBunking', () => {
    const started = () =>
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ status: 'started' }) })

    it('sends no season for the primary', async () => {
      const mockFetchWithAuth = started()
      await syncService.refreshBunking(mockFetchWithAuth)
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/custom/sync/refresh-bunking', {
        method: 'POST',
      })
    })

    it('refreshes the season it is given', async () => {
      const mockFetchWithAuth = started()
      await syncService.refreshBunking(mockFetchWithAuth, 2026)
      expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/custom/sync/refresh-bunking?year=2026', {
        method: 'POST',
      })
    })

    it('says a sync it needs is already running', async () => {
      const refused = vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: 'Bunking sync already in progress' }),
      })
      await expect(syncService.refreshBunking(refused)).rejects.toThrow(
        new Error('A sync this refresh needs is already running. Try again when it finishes.')
      )
    })

    it('says why the server refused a season it does not sync', async () => {
      const refused = vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: 'season is not synced "2024"' }),
      })
      await expect(syncService.refreshBunking(refused, 2024)).rejects.toThrow(
        'season is not synced "2024"'
      )
    })

    it('still fails plainly when the answer has no reason', async () => {
      const broken = vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.reject(new Error('not JSON')),
      })
      await expect(syncService.refreshBunking(broken)).rejects.toThrow(
        'the server did not start the refresh'
      )
    })
  })

  describe('refreshFamilyCamp', () => {
    it('should POST to the refresh-family-camp endpoint', async () => {
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ message: 'started', status: 'started' }),
      })

      await syncService.refreshFamilyCamp(mockFetchWithAuth)

      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.stringContaining('/refresh-family-camp'),
        expect.objectContaining({ method: 'POST' })
      )
    })

    /**
     * The weekend is the whole point of kindred#2601: without it the server
     * refreshes every family-camp weekend in the year, which is ~4x the work
     * and looks identical from the UI. A URL assertion is the only place that
     * contract is visible.
     */
    it('narrows the refresh to one weekend when given a session', async () => {
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'started' }),
      })

      await syncService.refreshFamilyCamp(mockFetchWithAuth, 900)

      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.stringContaining('/refresh-family-camp?session=900'),
        expect.objectContaining({ method: 'POST' })
      )
    })

    /**
     * Omitting the weekend must send NO query string rather than an empty or
     * "undefined" one — the server reads an absent session as "every weekend",
     * and `?session=undefined` would be rejected as invalid instead.
     */
    it('sends no session parameter when none is given', async () => {
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'started' }),
      })

      await syncService.refreshFamilyCamp(mockFetchWithAuth)

      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.not.stringContaining('session='),
        expect.objectContaining({ method: 'POST' })
      )
    })

    /**
     * Plan Review Focus 1: after the Oct 15 rollover the weekends on screen can
     * be the prior season's. The server resolves the weekend and runs the
     * whole chain in the season it is told, so the season must reach the URL.
     */
    it('refreshes the season it is given', async () => {
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'started' }),
      })

      await syncService.refreshFamilyCamp(mockFetchWithAuth, 900, 2026)

      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        '/api/custom/sync/refresh-family-camp?session=900&year=2026',
        expect.objectContaining({ method: 'POST' })
      )
    })
  })

  // Both Refresh buttons read a refusal the way the Sync cards do (utils/syncRefusal).
  describe.each([
    ['refreshBunking', syncService.refreshBunking],
    ['refreshFamilyCamp', syncService.refreshFamilyCamp],
  ])('%s, refused', (_name, refresh) => {
    const answers = (status: number, body: string) =>
      refresh(() => Promise.resolve(new Response(body, { status })))

    it.each([
      [
        400,
        {
          error:
            'invalid year parameter "2024": a staff-triggered sync covers the synced seasons 2027 and 2026',
        },
        'This sync runs only for 2027 and 2026, not 2024.',
      ],
      [
        500,
        { error: 'CAMPMINDER_SEASON_ID out of range (2010-2050): 1999' },
        'The season setting on the server is wrong and has to be fixed there.',
      ],
      [
        403,
        { data: {}, message: 'Permission required: bunking.manage.', status: 403 },
        "You don't have permission to do this.",
      ],
      [400, { error: 'a plain sentence' }, 'a plain sentence'],
      [400, { error: 'some_field is wrong' }, 'the server did not start the refresh'],
      [
        500,
        { data: {}, message: 'Something went wrong while processing your request.', status: 500 },
        'the server did not start the refresh',
      ],
    ])('answers %i %j in words for staff', async (status, body, shown) => {
      await expect(answers(status, JSON.stringify(body))).rejects.toThrow(new Error(shown))
    })

    it('fails plainly when the answer has no reason', async () => {
      await expect(answers(502, '<html>Bad Gateway</html>')).rejects.toThrow(
        new Error('the server did not start the refresh')
      )
    })
  })

  describe('uploadBunkRequestsCSV', () => {
    it('should include year parameter in upload URL when provided', async () => {
      const mockFile = new File(['PersonID,Last Name,First Name\n123,Doe,John'], 'test.csv', {
        type: 'text/csv',
      })
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            message: 'CSV uploaded successfully',
            filename: 'test.csv',
            header_count: 3,
            sync_started: false,
          }),
      })

      // Call with year parameter
      await syncService.uploadBunkRequestsCSV(mockFile, mockFetchWithAuth, 2024)

      // Verify the URL includes year parameter (appended with & since other params come first)
      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.stringContaining('&year=2024'),
        expect.any(Object)
      )
    })

    it('should not include year parameter when not provided', async () => {
      const mockFile = new File(['PersonID,Last Name,First Name\n123,Doe,John'], 'test.csv', {
        type: 'text/csv',
      })
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            message: 'CSV uploaded successfully',
            filename: 'test.csv',
            header_count: 3,
            sync_started: false,
          }),
      })

      // Call without year parameter
      await syncService.uploadBunkRequestsCSV(mockFile, mockFetchWithAuth)

      // Verify the URL does NOT include year parameter
      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.not.stringContaining('?year='),
        expect.any(Object)
      )
    })

    it('should send file as FormData', async () => {
      const mockFile = new File(['content'], 'test.csv', { type: 'text/csv' })
      let capturedBody: FormData | undefined

      const mockFetchWithAuth = vi
        .fn()
        .mockImplementation((_url: string, options?: RequestInit) => {
          capturedBody = options?.body as FormData
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                message: 'success',
                filename: 'test.csv',
                header_count: 1,
                sync_started: false,
              }),
          })
        })

      await syncService.uploadBunkRequestsCSV(mockFile, mockFetchWithAuth)

      expect(capturedBody).toBeInstanceOf(FormData)
      expect(capturedBody?.get('file')).toBe(mockFile)
    })

    it('should throw UploadError on non-ok response', async () => {
      const mockFile = new File(['content'], 'test.csv', { type: 'text/csv' })
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: false,
        json: () =>
          Promise.resolve({
            error: 'Missing required columns',
            missing_columns: ['PersonID'],
          }),
      })

      await expect(syncService.uploadBunkRequestsCSV(mockFile, mockFetchWithAuth)).rejects.toEqual({
        error: 'Missing required columns',
        missing_columns: ['PersonID'],
      })
    })

    // The answers are the server's own: `{ error, details }` from the upload route, `{ message }` from PocketBase.
    it.each([
      [
        'a season it does not sync',
        {
          error:
            'invalid year parameter "2025": a staff-triggered sync covers the synced seasons 2027 and 2026',
        },
        { error: 'This sync runs only for 2027 and 2026, not 2025.' },
      ],
      [
        'a file it cannot read, with what to do about it',
        { error: 'invalid CSV format: EOF', details: 'Please ensure the file is a valid CSV' },
        {
          error: "The file couldn't be read as a CSV.",
          details: 'Please ensure the file is a valid CSV',
        },
      ],
      [
        'a missing permission',
        { data: {}, message: 'Permission required: bunking.manage.', status: 403 },
        { error: "You don't have permission to do this." },
      ],
      ['no reason staff could use', { error: 'Invalid multipart form' }, { error: '' }],
    ])('puts a refused upload in words staff can use: %s', async (_name, sent, shown) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const answer = vi.fn().mockResolvedValue(new Response(JSON.stringify(sent), { status: 400 }))
      await expect(
        syncService.uploadBunkRequestsCSV(new File(['x'], 'a.csv'), answer, 2025)
      ).rejects.toMatchObject(shown)
    })

    it('gives no reason when the answer is not one the server wrote', async () => {
      const answer = vi.fn().mockResolvedValue(new Response('<html>Bad Gateway', { status: 502 }))
      await expect(
        syncService.uploadBunkRequestsCSV(new File(['x'], 'a.csv'), answer)
      ).rejects.toEqual({ error: '' })
    })

    it('should include run_process_requests=true parameter in upload URL', async () => {
      const mockFile = new File(['PersonID,Last Name,First Name\n123,Doe,John'], 'test.csv', {
        type: 'text/csv',
      })
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            message: 'CSV uploaded successfully',
            filename: 'test.csv',
            header_count: 3,
            sync_started: true,
            process_requests_started: true,
          }),
      })

      await syncService.uploadBunkRequestsCSV(mockFile, mockFetchWithAuth, 2024)

      // Verify the URL includes run_process_requests=true parameter
      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.stringContaining('run_process_requests=true'),
        expect.any(Object)
      )
    })

    it('should include both run_sync and run_process_requests parameters', async () => {
      const mockFile = new File(['PersonID,Last Name,First Name\n123,Doe,John'], 'test.csv', {
        type: 'text/csv',
      })
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            message: 'CSV uploaded successfully',
            filename: 'test.csv',
            header_count: 3,
            sync_started: true,
            process_requests_started: true,
          }),
      })

      await syncService.uploadBunkRequestsCSV(mockFile, mockFetchWithAuth)

      const calledUrl = mockFetchWithAuth.mock.calls[0]?.[0] as string

      // Verify URL includes both parameters
      expect(calledUrl).toContain('run_sync=true')
      expect(calledUrl).toContain('run_process_requests=true')
    })
  })
})
