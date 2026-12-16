export type KeyName = 'API_511_TOKEN' | 'ACTRANSIT_API_TOKEN'

/** Where each key comes from: the pages that hand them out. */
const KEYS: Record<KeyName, { from: string; url: string }> = {
  API_511_TOKEN: { from: '511.org', url: 'https://511.org/open-data/token' },
  ACTRANSIT_API_TOKEN: {
    from: 'AC Transit',
    url: 'https://api.actransit.org/transit/Account/Register',
  },
}

interface Props {
  name: KeyName
  /** What's missing without it, as the start of a sentence: "Ferry times need". */
  what: string
  className?: string
}

/** Stands in for data this copy of the dashboard has no key for: which key, and how to add it. */
export default function NeedsKey({ name, what, className = '' }: Props) {
  const { from, url } = KEYS[name]
  return (
    <p className={`text-sm text-slate-400 ${className}`}>
      🔑 {what} a free key from{' '}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sky-400 hover:underline"
      >
        {from}
      </a>
      . Add it to <code className="text-slate-300">.env</code> as{' '}
      <code className="break-all text-slate-300">{name}</code>, then restart the dashboard.
    </p>
  )
}
