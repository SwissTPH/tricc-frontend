import { useEffect, useState, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import AppBar from '@mui/material/AppBar'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import ListSubheader from '@mui/material/ListSubheader'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Toolbar from '@mui/material/Toolbar'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import {
  Icon,
  ProposalReview,
  ProposalsDialog,
  useProposals,
  useRegisterCommands,
} from '@tricc/editor'
import type { LocalRuntime } from '../adapters.js'
import { usePreferencesPanel } from './preferences-panel.js'

export const APP_NAME = 'DrawTricc'

/**
 * The ribbon above every page: the app name (or where the author is), the open project's
 * tools, the editing-mode menu, notifications and the profile menu (with Preferences).
 */
export function TopBar({
  local,
  storageLabel,
  storageWarning,
  tools,
  crumbs,
  bell,
}: {
  local: LocalRuntime
  storageLabel: string
  storageWarning?: string
  tools?: ReactNode
  /** Where the author is, after the app name: inside a project. */
  crumbs?: ReactNode
  bell?: ReactNode
}) {
  const prefs = usePreferencesPanel()
  useRegisterCommands([
    {
      id: 'app.preferences',
      group: 'App',
      label: prefs.open ? 'Close preferences' : 'Open preferences',
      keywords: ['settings', 'options'],
      run: prefs.toggle,
    },
  ])
  return (
    <AppBar
      position="static"
      className="tricc-topbar"
      sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}
    >
      <Toolbar
        variant="dense"
        sx={{ gap: 1.5, flexWrap: 'wrap', minHeight: 52, py: 0.5, px: { xs: 2, sm: 2 } }}
      >
        <Box
          component={RouterLink}
          to="/"
          data-testid="nav-home"
          aria-label={`${APP_NAME}: all projects`}
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.75,
            color: 'text.primary',
            textDecoration: 'none',
          }}
        >
          <Box
            component="img"
            src={`${import.meta.env.BASE_URL}icon.png`}
            alt=""
            sx={{ width: 28, height: 28, borderRadius: 1, display: 'block' }}
          />
          <Typography component="span" sx={{ fontWeight: 700, fontSize: 16 }}>
            {APP_NAME}
          </Typography>
        </Box>
        {crumbs}
        {/* Which store backs the open project. A user must know before they close the
            tab, not after. */}
        <Typography
          component="span"
          variant="caption"
          color="text.secondary"
          data-testid="storage-mode"
          sx={{ display: { xs: 'none', md: 'inline' } }}
        >
          {storageLabel}
        </Typography>
        {storageWarning && (
          <Tooltip title={storageWarning}>
            <Box
              component="span"
              role="note"
              aria-label={storageWarning}
              data-testid="storage-warning"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.5,
                color: 'warning.main',
                typography: 'caption',
              }}
            >
              <Icon name="warning" size={18} />
              <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>
                May be deleted
              </Box>
            </Box>
          </Tooltip>
        )}
        <div className="tricc-topbar__project">{tools}</div>
        <ModeMenu local={local} />
        {bell}
        <ProfileMenu local={local} onPreferences={prefs.toggle} />
      </Toolbar>
    </AppBar>
  )
}

/**
 * The author's initials (or a person icon before a name is set), opening a menu with who they
 * are and Preferences. There is no account: the name is the display name from Preferences.
 */
function ProfileMenu({ local, onPreferences }: { local: LocalRuntime; onPreferences: () => void }) {
  const [name, setName] = useState(local.identity.current().displayName)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  useEffect(
    () => local.identity.onChange(() => setName(local.identity.current().displayName)),
    [local],
  )
  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('')
  return (
    <>
      <Tooltip title={name.trim() || 'Profile'}>
        <IconButton
          data-testid="profile-menu"
          aria-label="Profile and preferences"
          aria-haspopup="menu"
          aria-expanded={anchor ? 'true' : undefined}
          onClick={(e) => setAnchor(e.currentTarget)}
        >
          <Avatar sx={{ width: 28, height: 28, fontSize: 13, bgcolor: 'primary.main' }}>
            {initials || <Icon name="person" size={18} />}
          </Avatar>
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <ListSubheader data-testid="profile-name" sx={{ lineHeight: '32px' }}>
          {name.trim() || 'No name set'}
        </ListSubheader>
        <MenuItem
          data-testid="nav-preferences"
          onClick={() => {
            setAnchor(null)
            onPreferences()
          }}
        >
          <ListItemIcon>
            <Icon name="settings" />
          </ListItemIcon>
          <ListItemText primary="Preferences" />
        </MenuItem>
      </Menu>
    </>
  )
}

const MODES = {
  editing: { icon: 'edit', label: 'Editing', caption: 'Edit the project directly' },
  viewing: {
    icon: 'visibility',
    label: 'Viewing',
    caption: 'Read without changing; discussions stay open',
  },
  proposing: {
    icon: 'rate_review',
    label: 'Proposing',
    caption: 'Changes kept aside until someone reviews and merges them',
  },
} as const

/**
 * Editing / Viewing / Proposing, presented like the mode menu of a shared document editor.
 * Proposing (feature/20261213-proposed-changes.md §5) is offered inside a project: it opens the
 * proposals, to start one or pick an open one.
 */
function ModeMenu({ local }: { local: LocalRuntime }) {
  const [readOnly, setReadOnly] = useState(local.identity.isReadOnly())
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const proposals = useProposals()
  const [picking, setPicking] = useState(false)
  const [reviewing, setReviewing] = useState<string | undefined>(undefined)
  useEffect(() => local.identity.onChange(() => setReadOnly(local.identity.isReadOnly())), [local])
  const proposing = proposals.active !== undefined
  const mode = proposing ? 'proposing' : readOnly ? 'viewing' : 'editing'
  const current = MODES[mode]
  const choose = (viewing: boolean) => {
    if (proposing) void proposals.leave()
    local.identity.setReadOnly(viewing)
    setReadOnly(viewing)
    setAnchor(null)
  }
  // Only the mode the author is not in; it is offered in Viewing mode too, to leave it.
  useRegisterCommands([
    readOnly
      ? {
          id: 'app.mode',
          group: 'App',
          label: 'Switch to Editing',
          keywords: ['mode', 'edit'],
          run: () => choose(false),
        }
      : {
          id: 'app.mode',
          group: 'App',
          label: 'Switch to Viewing',
          keywords: ['mode', 'read only', 'view'],
          run: () => choose(true),
        },
  ])
  return (
    <>
      <Button
        variant="text"
        color="inherit"
        data-testid="mode-menu"
        aria-label={`Mode: ${current.label}`}
        data-mode={mode}
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        startIcon={<Icon name={current.icon} />}
        endIcon={<Icon name="arrow_drop_down" />}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ borderRadius: 5, px: 1.5, '& .MuiButton-startIcon': { mr: { xs: 0, sm: 1 } } }}
      >
        <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
          {current.label}
        </Box>
      </Button>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {(['editing', 'viewing'] as const).map((key) => {
          const m = MODES[key]
          const selected = key === mode
          return (
            <MenuItem
              key={key}
              data-testid={`mode-${key}`}
              selected={selected}
              onClick={() => choose(key === 'viewing')}
            >
              <ListItemIcon>
                <Icon name={m.icon} />
              </ListItemIcon>
              <ListItemText primary={m.label} secondary={m.caption} />
              {selected && <Icon name="check" style={{ marginLeft: 12 }} />}
            </MenuItem>
          )
        })}
        <MenuItem
          data-testid="mode-proposing"
          selected={proposing}
          disabled={!proposals.available || readOnly}
          onClick={() => {
            setAnchor(null)
            setPicking(true)
          }}
        >
          <ListItemIcon>
            <Icon name={MODES.proposing.icon} />
          </ListItemIcon>
          <ListItemText
            primary={MODES.proposing.label}
            secondary={
              proposals.available
                ? readOnly
                  ? 'Switch to Editing first'
                  : MODES.proposing.caption
                : 'Inside a project'
            }
          />
          {proposing && <Icon name="check" style={{ marginLeft: 12 }} />}
        </MenuItem>
      </Menu>
      {picking && (
        <ProposalsDialog
          onClose={() => setPicking(false)}
          onReview={(id) => {
            setPicking(false)
            setReviewing(id)
          }}
        />
      )}
      {reviewing && <ProposalReview id={reviewing} onClose={() => setReviewing(undefined)} />}
    </>
  )
}
