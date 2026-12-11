import type { HallOfFameEntry, PublicRecordBoard, PublicRecordsData } from "@/lib/records/types";
import s from "./RecordsHallOfFame.module.css";

function Leaderboard({
  program,
  gender,
  entries,
}: {
  program: string;
  gender: "women" | "men";
  entries: HallOfFameEntry[];
}) {
  return (
    <section className={s.board} aria-label={`${program} ${gender} leaders`}>
      <h3>{gender === "women" ? "Women" : "Men"}</h3>
      {entries.length ? (
        <table className={s.table}>
          <caption className="sr-only">{program} {gender}</caption>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">Rank</span>#</th>
              <th scope="col">Athlete</th>
              <th scope="col">Records</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((athlete) => (
              <tr key={athlete.id}>
                <td className={s.rank}>{athlete.rank}</td>
                <th scope="row">{athlete.name}</th>
                <td className={s.count}>
                  <span title={`${athlete.individual} individual, ${athlete.relays} relay`}>
                    {athlete.records}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className={s.empty}>No current records to rank.</p>}
    </section>
  );
}

function ProgramLeaders({ name, board }: { name: string; board: PublicRecordBoard | null }) {
  return (
    <section className={s.program} aria-label={`${name} Hall of Fame`}>
      <h2>{name}</h2>
      {board ? (
        <>
          <div className={s.boards}>
            <Leaderboard program={name} gender="women" entries={board.hallOfFame.women} />
            <Leaderboard program={name} gender="men" entries={board.hallOfFame.men} />
          </div>
          {board.hallOfFame.unassignedRelayAppearances > 0 && (
            <p className={s.note}>
              {board.hallOfFame.unassignedRelayAppearances} relay {board.hallOfFame.unassignedRelayAppearances === 1 ? "appearance is" : "appearances are"} not counted because the swimmer’s identity or category could not be confirmed.
            </p>
          )}
        </>
      ) : (
        <p className={s.empty} role="status">{name} records are temporarily unavailable.</p>
      )}
    </section>
  );
}

export default function RecordsHallOfFame({ records }: { records: PublicRecordsData }) {
  return (
    <section aria-label="Hall of Fame" className={s.hall}>
      <ProgramLeaders name="USA Swimming" board={records.club} />
      <ProgramLeaders name="US Masters" board={records.mastersAll} />
    </section>
  );
}
