/**
 * Sample alerts for the Alerts page mock (shaped like the MERLIC alert list). Not real data:
 * nothing reads or writes the API here. The real list will come from GET /digital-twin/events.
 */
export default [
  { id: 1, title: 'Final Assembly & QA NOK Defect', detail: 'PCB-2026-NG01 failed optical check (44 ms)', station: 'ST-04', stationName: 'Final Assembly & QA',
    at: '2026-12-18T09:17:37+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 2, title: 'Post-Reflow Solder AOI NOK Defect', detail: 'PCB-2026-NG02 failed optical check (51 ms)', station: 'ST-03', stationName: 'Post-Reflow Solder AOI',
    at: '2026-12-18T09:17:32+07:00', level: 'critical', status: 'active', device: 'online' },
  { id: 3, title: 'Pre-Reflow Placement NOK Defect', detail: 'PCB-2026-NG03 failed optical check (58 ms)', station: 'ST-02', stationName: 'Pre-Reflow Placement',
    at: '2026-12-18T09:17:31+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 4, title: 'Incoming Bare PCB NOK Defect', detail: 'PCB-2026-NG04 failed optical check (65 ms)', station: 'ST-01', stationName: 'Incoming Bare PCB',
    at: '2026-12-18T09:17:26+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 5, title: 'Final Assembly & QA NOK Defect', detail: 'PCB-2026-NG01 failed optical check (47 ms)', station: 'ST-04', stationName: 'Final Assembly & QA',
    at: '2026-12-18T09:17:20+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 6, title: 'Post-Reflow Solder AOI NOK Defect', detail: 'PCB-2026-NG02 failed optical check (54 ms)', station: 'ST-03', stationName: 'Post-Reflow Solder AOI',
    at: '2026-12-18T09:17:15+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 7, title: 'Pre-Reflow Placement NOK Defect', detail: 'PCB-2026-NG03 failed optical check (61 ms)', station: 'ST-02', stationName: 'Pre-Reflow Placement',
    at: '2026-12-18T09:17:09+07:00', level: 'critical', status: 'active', device: 'offline' },
  { id: 8, title: 'Incoming Bare PCB NOK Defect', detail: 'PCB-2026-NG04 failed optical check (68 ms)', station: 'ST-01', stationName: 'Incoming Bare PCB',
    at: '2026-12-18T09:17:04+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 9, title: 'Final Assembly & QA NOK Defect', detail: 'PCB-2026-NG01 failed optical check (50 ms)', station: 'ST-04', stationName: 'Final Assembly & QA',
    at: '2026-12-18T09:16:58+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 10, title: 'Post-Reflow Solder AOI NOK Defect', detail: 'PCB-2026-NG02 failed optical check (57 ms)', station: 'ST-03', stationName: 'Post-Reflow Solder AOI',
    at: '2026-12-18T09:16:52+07:00', level: 'warning', status: 'acknowledged', device: 'online' },
  { id: 11, title: 'Pre-Reflow Placement NOK Defect', detail: 'PCB-2026-NG03 failed optical check (64 ms)', station: 'ST-02', stationName: 'Pre-Reflow Placement',
    at: '2026-12-18T09:16:47+07:00', level: 'warning', status: 'active', device: 'online' },
  { id: 12, title: 'Incoming Bare PCB NOK Defect', detail: 'PCB-2026-NG04 failed optical check (46 ms)', station: 'ST-01', stationName: 'Incoming Bare PCB',
    at: '2026-12-18T09:16:41+07:00', level: 'critical', status: 'active', device: 'online' },
  { id: 13, title: 'Final Assembly & QA NOK Defect', detail: 'PCB-2026-NG01 failed optical check (53 ms)', station: 'ST-04', stationName: 'Final Assembly & QA',
    at: '2026-12-18T09:16:36+07:00', level: 'warning', status: 'acknowledged', device: 'online' },
  { id: 14, title: 'Post-Reflow Solder AOI NOK Defect', detail: 'PCB-2026-NG02 failed optical check (60 ms)', station: 'ST-03', stationName: 'Post-Reflow Solder AOI',
    at: '2026-12-18T09:16:30+07:00', level: 'warning', status: 'active', device: 'online' },
]
