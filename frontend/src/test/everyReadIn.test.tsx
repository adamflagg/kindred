import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { everyReadIn } from './everyReadIn'

const answer = (words: string) => new Promise<string>((resolve) => setTimeout(resolve, 5, words))

function Second() {
  const { data } = useQuery({ queryKey: ['second'], queryFn: () => answer('second in') })
  return <p>{data}</p>
}
function First() {
  const { data } = useQuery({ queryKey: ['first'], queryFn: () => answer('first in') })
  return data === undefined ? null : <Second />
}

it('waits for a read that only starts once the first answer is drawn, and for it to be drawn', async () => {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <First />
    </QueryClientProvider>
  )
  await everyReadIn(client)
  expect(screen.getByText('second in')).toBeInTheDocument()
})
