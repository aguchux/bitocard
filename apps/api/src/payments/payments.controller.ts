import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUrl, Matches, Max, Min } from 'class-validator';
import { paymentGateways } from './payment-providers.js';
import { type Caller, CurrentCaller, resellerOf, Roles, Scopes } from '../auth/caller.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { Mode } from '../ledger/mode.js';
import { modeHeader, PageDto, WalletCurrencyDto } from '../ledger/wallet.controller.js';
import { ChargebacksService } from './chargebacks.service.js';
import { PaymentsService } from './payments.service.js';

/** Largest single top-up or deposit simulation, in minor units. */
const maxAmount = 100_000_000_00;

class CreateTopUpDto {
  @ApiProperty({ description: 'Minor units of the wallet currency (for example 500000 = NGN 5,000.00).', minimum: 100, example: 500000 })
  @IsInt() @Min(100) @Max(maxAmount)
  amount: number;

  @ApiPropertyOptional({ description: 'How to pay: one of the methods `GET /v1/wallet/payment-methods` lists (default: the first). Test mode always uses the sandbox payment page.', enum: Object.keys(paymentGateways) })
  @IsOptional() @IsIn(Object.keys(paymentGateways))
  method?: string;

  @ApiPropertyOptional({ description: 'HTTPS page the payer returns to after paying.' })
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  return_url?: string;

  @ApiPropertyOptional({ description: 'Which wallet to top up: `USD`, or your country\'s currency (the default). `amount` is in its minor units.', example: 'USD' })
  @IsOptional() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value)) @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter code' })
  currency?: string;
}

class ReservedAccountsDto {
  @ApiPropertyOptional({ description: "Nigeria, live, where Paystack is in the market's order: the bank code (from `GET /v1/wallet/reserved-accounts/banks`) of an account linked to the owner's BVN, which Paystack validates the owner with before opening the account number.", example: '058' })
  @IsOptional() @Matches(/^[\w-]{2,20}$/, { message: 'bank_code must be a bank code' })
  bank_code?: string;

  @ApiPropertyOptional({ description: 'Nigeria, live, where Paystack is in the market\'s order: the 10-digit number of that bank account.', example: '0123456789' })
  @IsOptional() @Matches(/^\d{10}$/, { message: 'account_number must be 10 digits' })
  account_number?: string;

  @ApiPropertyOptional({ description: "Nigeria, live, where Paystack comes first in the market's order: the business owner's BVN (11 digits), passed to the bank and never kept. Where Flutterwave comes first, the owner's BVN check (`POST /v1/account/bvn`) is used instead.", example: '22222222222' })
  @IsOptional() @Matches(/^\d{11}$/, { message: 'bvn must be 11 digits' })
  bvn?: string;

  @ApiPropertyOptional({ description: "Ghana: the phone number the bank opens the account with (+233…). Defaults to the owner's verified phone.", example: '+233241234567' })
  @IsOptional() @Matches(/^[+\d][\d ]{8,15}$/, { message: 'phone must be a phone number' })
  phone?: string;

  @ApiPropertyOptional({ description: "The owner's date of birth (YYYY-MM-DD, at least 18): required live where the wallet is funded only through its account number (Nigeria and Ghana).", example: '1990-04-21' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date_of_birth must be YYYY-MM-DD' })
  date_of_birth?: string;
}

class SimulateTopUpDto {
  @ApiProperty({ enum: ['succeeded', 'failed'] })
  @IsIn(['succeeded', 'failed'])
  outcome: 'succeeded' | 'failed';
}

class SimulateDepositDto {
  @ApiProperty({ description: 'Minor units.', minimum: 100 })
  @IsInt() @Min(100) @Max(maxAmount)
  amount: number;
}

@ApiTags('Wallet')
@ApiBearerAuth()
@modeHeader
@Roles('admin', 'finance')
@Controller('wallet')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly chargebacks: ChargebacksService,
  ) {}

  @ApiOperation({
    summary: 'List chargebacks',
    description:
      'Card payments into your wallet or your store that the cardholder disputed (chargebacks), newest first. While one is `open` its amount is held from your wallet (`held`; what the wallet could not cover is `shortfall`) and withdrawals wait (`payouts_on_hold`). Won: the hold comes back. Lost: it is returned to the cardholder. BitoCard settles the chargeback with you; you settle it with your customer, through the dispute it opens for you.',
  })
  @Scopes('wallet:read')
  @Get('chargebacks')
  listChargebacks(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() page: PageDto) {
    return this.chargebacks.forReseller(resellerOf(caller), mode, page);
  }

  @ApiOperation({
    summary: 'List top-up payment methods',
    description:
      'The ways to top up a wallet in your country, best first: card, bank or mobile money, as BitoCard offers them in your market. Pass `currency=USD` for the US dollar wallet (methods that take dollars, usually card). Empty when none is available yet (reserved bank accounts may still be, for the country wallet), and for the country wallet in Nigeria and Ghana, which is funded by bank transfer to your reserved account, only Paystack in Nigeria and nothing in Ghana (`POST /v1/wallet/top-ups` answers `bank_account_required` for any other method).',
  })
  @Scopes('wallet:read')
  @Get('payment-methods')
  topUpMethods(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() query: WalletCurrencyDto) {
    return this.payments.topUpMethods(resellerOf(caller), mode, query.currency);
  }

  @ApiOperation({
    summary: 'Top up the wallet',
    description:
      'Returns a `checkout_url` for the payer to pay with the chosen `method` (card, bank or mobile money; see `GET /v1/wallet/payment-methods`). The wallet is credited once the payment provider confirms it. Live top-ups need a verified business; in test mode, finish it with the simulate endpoint.',
  })
  @Scopes('wallet:write')
  @Post('top-ups')
  async createTopUp(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() body: CreateTopUpDto) {
    const resellerId = resellerOf(caller);
    const payer = await this.payments.contactFor(resellerId, caller.kind === 'session' ? caller.userId : null);
    return this.payments.createTopUp(resellerId, mode, payer, body);
  }

  @ApiOperation({ summary: 'List top-ups', description: 'Checkout payments and bank transfers into your reserved accounts, newest first; `source` is `checkout` or `bank_transfer`.' })
  @Scopes('wallet:read')
  @Get('top-ups')
  listTopUps(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() page: PageDto) {
    return this.payments.listTopUps(resellerOf(caller), mode, page);
  }

  @ApiOperation({ summary: 'Get a top-up', description: 'A pending top-up is checked with the payment provider first.' })
  @Scopes('wallet:read')
  @Get('top-ups/:id')
  getTopUp(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.getTopUp(resellerOf(caller), mode, id);
  }

  @ApiOperation({
    summary: 'Cancel a top-up',
    description:
      'Closes a pending top-up the payer gave up on, so it no longer shows as waiting (`status: failed`, `failure_reason` says it was cancelled). The payment provider is asked first: a top-up already paid is credited and returned as `succeeded` instead. A top-up that is no longer pending is returned unchanged. Unpaid top-ups also close by themselves after BitoCard’s payment timeout.',
  })
  @Scopes('wallet:write')
  @Post('top-ups/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelTopUp(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.cancelTopUp(resellerOf(caller), mode, id);
  }

  @ApiOperation({ summary: 'Simulate a top-up result (test mode)', description: 'Completes a sandbox top-up as paid or failed.' })
  @Scopes('wallet:write')
  @Post('top-ups/:id/simulate')
  @HttpCode(HttpStatus.OK)
  simulateTopUp(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: SimulateTopUpDto) {
    return this.payments.simulateTopUp(resellerOf(caller), mode, id, body.outcome);
  }

  @ApiOperation({ summary: 'List reserved bank accounts', description: 'Bank transfers into these accounts top up the wallet.' })
  @Scopes('wallet:read')
  @Get('reserved-accounts')
  listReservedAccounts(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode) {
    return this.payments.listReservedAccounts(resellerOf(caller), mode);
  }

  @ApiOperation({
    summary: 'Create reserved bank accounts',
    description:
      'Where your country offers them. Asking again returns the existing accounts. Live accounts need a verified business and BitoCard to switch them on for you (not needed where the country wallet is funded only through its account number: Nigeria and Ghana, which then also need the owner\'s `date_of_birth`); in Nigeria, where Flutterwave comes first in the market’s order, the owner must pass the BVN check first (`POST /v1/account/bvn`), whose BVN the bank uses, and where Paystack comes first the owner’s `bvn` and `date_of_birth` come with the request; where Paystack is in the order the request also names a bank account linked to the BVN (`bank_code`, `account_number`), which Paystack validates before opening the account: until it answers this returns 409 `reserved_account_validating`, and the list’s `validation` says how it stands; in Ghana the owner must pass the identity check, and the bank needs a phone number (`phone`, else the owner\'s verified one).',
  })
  @Scopes('wallet:write')
  @Post('reserved-accounts')
  async createReservedAccounts(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() body: ReservedAccountsDto) {
    const resellerId = resellerOf(caller);
    const owner = await this.payments.contactFor(resellerId, caller.kind === 'session' ? caller.userId : null);
    return this.payments.createReservedAccounts(resellerId, mode, owner, body);
  }

  @ApiOperation({
    summary: 'Banks for the account linked to the BVN',
    description: 'Nigeria: the banks (and codes) to choose from for `bank_code` when Paystack validates the owner before opening the account number.',
  })
  @Scopes('wallet:read')
  @Get('reserved-accounts/banks')
  validationBanks(@Mode() mode: LedgerMode) {
    return this.payments.validationBanks(mode);
  }

  @ApiOperation({ summary: 'Simulate a bank transfer into a reserved account (test mode)' })
  @Scopes('wallet:write')
  @Post('reserved-accounts/:id/simulate-deposit')
  @HttpCode(HttpStatus.OK)
  simulateDeposit(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: SimulateDepositDto) {
    return this.payments.simulateDeposit(resellerOf(caller), mode, id, body.amount);
  }
}
