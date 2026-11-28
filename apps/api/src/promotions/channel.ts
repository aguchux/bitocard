/** The app names itself in `BitoCard-App: ios|android/<version>`; anything else is the website. */
export const channelOf = (app: string | undefined) => (app && /^(ios|android)\//i.test(app.trim()) ? ('app' as const) : ('web' as const));
