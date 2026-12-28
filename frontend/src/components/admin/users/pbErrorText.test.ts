import { describe, it, expect } from 'vitest'
import { ClientResponseError } from 'pocketbase'
import { pbErrorText } from './pbErrorText'

function pbError(response: Record<string, unknown>) {
  return new ClientResponseError({ status: 400, response })
}

describe('pbErrorText', () => {
  it('prefers the guard message nested in a batch failure and strips its period', () => {
    const err = pbError({
      status: 400,
      message: 'Batch transaction failed.',
      data: {
        requests: {
          '1': {
            code: 'batch_request_failed',
            message: 'Batch request failed.',
            response: {
              status: 403,
              message: "You can't change your own roles. Ask an admin.",
              data: {},
            },
          },
        },
      },
    })
    expect(pbErrorText(err)).toBe("You can't change your own roles. Ask an admin")
  })

  it('uses the first field error message', () => {
    const err = pbError({
      status: 400,
      message: 'Failed to create record.',
      data: { slug: { code: 'validation_not_unique', message: 'Value must be unique.' } },
    })
    expect(pbErrorText(err)).toBe('Value must be unique')
  })

  it('falls back to err.message, one trailing period stripped', () => {
    expect(pbErrorText(pbError({ status: 400, message: 'Something broke.', data: {} }))).toBe(
      'Something broke'
    )
    expect(pbErrorText(new Error('Network down'))).toBe('Network down')
  })

  it('handles non-errors', () => {
    expect(pbErrorText('nope')).toBe('Unknown error')
  })

  describe('for a form that names its fields', () => {
    const fields = {
      name: { label: 'Name', taken: 'another role has this name', blank: 'the role needs a name' },
      permissions: { label: 'Permissions', blank: 'no permissions are chosen' },
    }
    const refused = (data: Record<string, unknown>) =>
      pbErrorText(pbError({ status: 400, message: 'Failed to create record.', data }), fields)

    it('says which field is taken or blank', () => {
      const taken = { code: 'validation_not_unique', message: 'Value must be unique.' }
      const blank = { code: 'validation_required', message: 'Cannot be blank.' }
      expect(refused({ name: taken })).toBe('another role has this name')
      expect(refused({ permissions: blank })).toBe('no permissions are chosen')
      expect(refused({ name: blank, permissions: blank })).toBe(
        'the role needs a name, and no permissions are chosen'
      )
    })
    it('puts the field before any other reason', () => {
      const long = { code: 'validation_length', message: 'Must be no more than 100 character(s).' }
      expect(refused({ name: long })).toBe('Name: Must be no more than 100 character(s)')
      expect(refused({ slug: long })).toBe('Must be no more than 100 character(s)')
    })
    it('leaves an error about no field as it is', () => {
      expect(pbErrorText(new Error('Network down'), fields)).toBe('Network down')
    })
  })
})
