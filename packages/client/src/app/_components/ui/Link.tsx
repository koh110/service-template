import { Link as RadixLink } from '@radix-ui/themes'
import NextLink from 'next/link'
import type { ComponentProps } from 'react'

export type LinkProps = ComponentProps<typeof NextLink> & {
  radix?: ComponentProps<typeof RadixLink>
}
export function Link({ children, radix, ...props }: LinkProps) {
  return (
    <RadixLink {...radix} asChild>
      <NextLink {...props}>{children}</NextLink>
    </RadixLink>
  )
}
