// Keep the original migration in the history and reverse its role change
// for databases that already applied it before the feature was reverted.
export {
  down as up,
  up as down,
} from './20261124T170000-agent-space-members-writer';
