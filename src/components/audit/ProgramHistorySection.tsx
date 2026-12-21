import React, { useMemo } from 'react';
import { useTenant } from '../../context/TenantContext';
import { useProgramHistory } from '../../hooks/useProgramHistory';
import { useToolRegister } from '../../hooks/useToolRegister';
import { useVendorRegister } from '../../hooks/useVendorRegister';
import { useDocumentRegister } from '../../hooks/useDocumentRegister';
import { useTeams } from '../../hooks/useTeams';
import { historySubjectNames, programHistoryRowView } from '../../data/history/programHistoryView';
import { ProgramHistoryPanel } from './ProgramHistoryPanel';

/** The open program's server-side change history (#373). Names of tools, vendors, documents and teams come from the register lists already held in React state. */
export const ProgramHistorySection: React.FC = () => {
  const { activeProgram, activeFramework } = useTenant();
  const history = useProgramHistory();
  const tools = useToolRegister();
  const vendors = useVendorRegister();
  const documents = useDocumentRegister();
  const teams = useTeams();
  const names = useMemo(() => historySubjectNames({
    tool: { status: tools.status, items: tools.tools },
    vendor: { status: vendors.status, items: vendors.vendors },
    document: { status: documents.status, items: documents.documents },
    team: { status: teams.status, items: teams.teams },
  }), [tools.status, tools.tools, vendors.status, vendors.vendors, documents.status, documents.documents, teams.status, teams.teams]);
  const rows = useMemo(() => history.events.map((e) => programHistoryRowView(e, activeFramework, names)), [history.events, activeFramework, names]);
  return (
    <ProgramHistoryPanel
      programName={activeProgram?.name ?? null}
      archived={Boolean(activeProgram?.archived)}
      status={history.status}
      errorText={history.errorText}
      rows={rows}
      area={history.area}
      onAreaChange={history.setArea}
      hasOlder={history.hasOlder}
      loadingOlder={history.loadingOlder}
      olderError={history.olderError}
      onLoadOlder={history.loadOlder}
      onReload={history.reload}
    />
  );
};
