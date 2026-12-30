process.env.STEPFIELD_PROCESS_ROLE = "worker";
process.env.STEPFIELD_AUTO_MIGRATE ??= "false";
await import("./index");
export {};
