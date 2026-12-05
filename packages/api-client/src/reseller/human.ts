import { bitocardApi } from '../base';

export type HumanSurface = 'customer_signin' | 'customer_signup' | 'reseller_signin' | 'reseller_signup';
/** Where BitoCard's human check is asked now (`GET /v1/human`). */
export type HumanCheckState = { object: 'human_check' } & Record<HumanSurface, boolean>;
export type HumanChallengeReply = { object: 'human_challenge'; id: string; width: number; height: number; piece_size: number; piece_y: number; image: string; piece: string; attempts_left: number; expires_at: string };
export type HumanVerifyReply = { object: 'human_check_result'; passed: true; token: string; expires_in: number } | { object: 'human_check_result'; passed: false; retry: boolean; attempts_left: number };

/** BitoCard's human check, before signing in and up (public). */
export const humanCheckApi = bitocardApi.injectEndpoints({
  endpoints: build => ({
    humanCheckState: build.query<HumanCheckState, void>({ query: () => '/v1/human', keepUnusedDataFor: 0 }),
    startHumanChallenge: build.mutation<HumanChallengeReply, { surface: HumanSurface }>({ query: body => ({ url: '/v1/human/challenges', method: 'POST', body }) }),
    verifyHumanChallenge: build.mutation<HumanVerifyReply, { id: string; x: number; trace: Array<[number, number]> }>({
      query: ({ id, ...body }) => ({ url: `/v1/human/challenges/${id}/verify`, method: 'POST', body }),
    }),
  }),
});

export const { useHumanCheckStateQuery, useStartHumanChallengeMutation, useVerifyHumanChallengeMutation } = humanCheckApi;
