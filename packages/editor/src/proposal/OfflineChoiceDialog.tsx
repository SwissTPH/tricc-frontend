import { useState } from 'react'
import { Dialog } from '../components/Dialog.js'
import { Button } from '../components/ui/button.js'
import { useProposals } from './context.js'

export interface OfflineChoiceDialogProps {
  open: boolean
  /** Offer *Work in a proposal*: the person may propose and the project allows it offline. */
  canPropose: boolean
  /**
   * Try the connection again. Resolves `true` once the server answers (the host then closes the
   * dialog); `false`, or a failure, keeps it open with *Still offline*.
   */
  onReconnect: () => Promise<boolean>
  /** The host switches to proposal mode; the dialog then starts or picks a proposal. */
  onPropose: () => void
  /** The host switches to read-only mode. */
  onRead: () => void
  onClose: () => void
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * The question asked when a change is held (feature/20261223-offline-building-blocks.md §1 D):
 * *Reconnect*, *Work in a proposal* or *Read only*. The host decides when to show it (offline, a
 * change attempted); the change itself is not applied, and the author makes it again once they
 * have chosen. *Work in a proposal* starts a proposal, or opens one of the open ones.
 */
export function OfflineChoiceDialog({
  open,
  canPropose,
  onReconnect,
  onPropose,
  onRead,
  onClose,
}: OfflineChoiceDialogProps) {
  if (!open) return null
  return (
    <Choice
      canPropose={canPropose}
      onReconnect={onReconnect}
      onPropose={onPropose}
      onRead={onRead}
      onClose={onClose}
    />
  )
}

/** The dialog's content; mounted only while open, so it starts on the question each time. */
function Choice({
  canPropose,
  onReconnect,
  onPropose,
  onRead,
  onClose,
}: Omit<OfflineChoiceDialogProps, 'open'>) {
  const proposals = useProposals()
  const [step, setStep] = useState<'choose' | 'proposal'>('choose')
  const [reconnecting, setReconnecting] = useState(false)
  const [stillOffline, setStillOffline] = useState(false)
  const [tag, setTag] = useState('')
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const openProposals = proposals.proposals.filter((p) => p.status === 'open')

  const reconnect = async () => {
    setReconnecting(true)
    setStillOffline(false)
    const back = await onReconnect().catch(() => false)
    setReconnecting(false)
    setStillOffline(!back)
  }

  const propose = () => {
    onPropose()
    // Without the proposal tools there is nothing to pick: the mode is enough.
    if (proposals.available) setStep('proposal')
    else onClose()
  }

  const run = (fn: () => Promise<unknown>) => {
    setError(undefined)
    fn().then(onClose, (e: unknown) => setError(errorText(e)))
  }

  if (step === 'proposal') {
    return (
      <Dialog
        testId="offline-choice"
        titleId="offline-choice-title"
        title="Work in a proposal"
        onClose={onClose}
      >
        <p className="tricc-proposal-panel__hint">
          Your changes go into a proposal, sent for review once the connection is back. The
          guideline itself does not change.
        </p>
        {error && (
          <p
            className="tricc-proposal-panel__error"
            role="alert"
            data-testid="offline-choice-error"
          >
            {error}
          </p>
        )}
        <form
          className="tricc-proposal-panel__new"
          data-testid="offline-proposal-new"
          onSubmit={(event) => {
            event.preventDefault()
            run(() => proposals.start({ tag, title }))
          }}
        >
          <label>
            Tag
            <input
              data-testid="offline-proposal-tag"
              value={tag}
              placeholder="weight-in-kg"
              onChange={(event) => setTag(event.target.value)}
            />
          </label>
          <label>
            Title
            <input
              data-testid="offline-proposal-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <Button type="submit" size="sm" data-testid="offline-proposal-start">
            Start proposing
          </Button>
        </form>
        {openProposals.length > 0 && (
          <>
            <p className="tricc-proposal-panel__hint">Or go on with an open proposal:</p>
            <ul className="tricc-proposal-list">
              {openProposals.map((p) => (
                <li key={p.id} data-testid="offline-proposal-row">
                  <strong>{p.title}</strong> <code>{p.tag}</code>{' '}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="offline-proposal-open"
                    onClick={() => run(() => proposals.open(p.id))}
                  >
                    Edit proposal
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Dialog>
    )
  }

  return (
    <Dialog
      testId="offline-choice"
      titleId="offline-choice-title"
      title="You are offline"
      onClose={onClose}
    >
      <p>
        This change was not made: the server cannot be reached. Choose how to go on, then make the
        change again.
      </p>
      {stillOffline && (
        <p className="tricc-proposal-panel__error" role="status" data-testid="offline-still">
          Still offline.
        </p>
      )}
      <div className="tricc-proposal-panel__tools">
        <Button
          type="button"
          size="sm"
          data-testid="offline-reconnect"
          disabled={reconnecting}
          onClick={() => void reconnect()}
        >
          {reconnecting ? 'Reconnecting…' : 'Reconnect'}
        </Button>
        {canPropose && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="offline-propose"
            onClick={propose}
          >
            Work in a proposal
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="offline-read"
          onClick={() => {
            onRead()
            onClose()
          }}
        >
          Read only
        </Button>
      </div>
      <p className="tricc-proposal-panel__hint">
        {canPropose
          ? 'Work in a proposal: your changes are kept aside and sent for review once the connection is back. Read only: look, change nothing.'
          : 'Read only: look, change nothing.'}
      </p>
    </Dialog>
  )
}
