// 팀 탭 본문: 지금 일하는 팀원의 터미널 칸 격자만 보인다 (나를 기다려요·진행 중·끝남 목록은 없다).
// 적용·결과·다시 시키기·치우기는 채팅과 작업 보드에서 한다.
import { useOfficeTeams } from "../store";
import { WorkingTerminals } from "./WorkingTerminals";

export function ReportFeed({ only }: { only: string }) {
  const hit = useOfficeTeams().find((x) => x.project.id === only);
  if (!hit) return null;
  return <WorkingTerminals project={hit.project} team={hit.team} />;
}
