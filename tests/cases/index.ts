import { ABUSE_CASES } from "./abuse.cases";
import { ACCESS_CASES } from "./access.cases";
import { DELETION_CASES } from "./deletion.cases";
import { DEVICE_CASES } from "./devices.cases";
import { EXPORT_CASES } from "./export.cases";
import { GATEWAY_CASES } from "./gateway.cases";
import { GATEWAY_LIVENESS_CASES } from "./gateway-liveness.cases";
import { INPUT_CASES } from "./input.cases";
import { REAUTH_CASES } from "./reauth.cases";
import { LINK_CLOSURE_CASES } from "./links-closures.cases";
import { MASTER_CASES } from "./masters.cases";
import { SCENARIO_CASES } from "./scenarios.cases";
import { APPROVAL_WARNING_CASES } from "./approval-warnings.cases";
import { IMPORT_ERROR_CASES } from "./import-errors.cases";
import { MONITOR_CASES } from "./monitor.cases";
import { PROXY_SUBJECT_CASES } from "./proxy-subject.cases";
import { RESERVATION_APPLY_CASES } from "./reservation-apply.cases";
import { RESERVATION_BATCH_CASES } from "./reservation-batch.cases";
import { ROLE_CASES } from "./roles.cases";
import { ROOM_STATUS_CASES } from "./room-status.cases";
import { BLOCK_CASES } from "./room-block.cases";
import { RESERVATION_CASES } from "./reservation.cases";
import type { TestCase } from "./schema";
import { TIMETABLE_IMPORT_CASES } from "./timetable-import.cases";
import { TIMETABLE_IMPORT_2_CASES } from "./timetable-import-2.cases";

// 全分野のテストケース台帳。分野を足したら、ここに足す(照合・結果の記録・報告書は、これを読む)。
export const ALL_CASES: readonly TestCase[] = [
  ...RESERVATION_CASES,
  ...BLOCK_CASES,
  ...TIMETABLE_IMPORT_CASES,
  ...TIMETABLE_IMPORT_2_CASES,
  ...MASTER_CASES,
  ...LINK_CLOSURE_CASES,
  ...EXPORT_CASES,
  ...ACCESS_CASES,
  ...DELETION_CASES,
  ...GATEWAY_CASES,
  ...DEVICE_CASES,
  ...GATEWAY_LIVENESS_CASES,
  ...SCENARIO_CASES,
  ...ROOM_STATUS_CASES,
  ...RESERVATION_APPLY_CASES,
  ...RESERVATION_BATCH_CASES,
  ...MONITOR_CASES,
  ...PROXY_SUBJECT_CASES,
  ...IMPORT_ERROR_CASES,
  ...APPROVAL_WARNING_CASES,
  ...ROLE_CASES,
  ...INPUT_CASES,
  ...REAUTH_CASES,
  ...ABUSE_CASES,
];
