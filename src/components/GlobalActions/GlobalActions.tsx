import { JoinGroup } from './JoinGroup';

type GlobalActionsProps = {
  /** GO: App's phone layout (narrower than 900 px) is on screen. */
  mobile?: boolean;
};

export const GlobalActions = ({ mobile = false }: GlobalActionsProps) => {
  return (
    <>
      <JoinGroup mobile={mobile} />
    </>
  );
};
