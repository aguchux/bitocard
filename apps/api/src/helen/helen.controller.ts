import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, SessionOnly } from '../auth/caller.js';
import { PrismaService } from '../database/prisma.service.js';
import { ProductOnly } from '../products/product.js';
import { HelenIndexService } from './index.service.js';
import { HelenService, type HelenAdmin } from './helen.service.js';
import { allSourceKinds } from './sources.js';

class AskDto {
  @IsString() @Length(1, 4000)
  message: string;

  @IsOptional() @IsUUID()
  thread_id?: string;
}

class SearchDto {
  @IsString() @Length(1, 500)
  q: string;
}

class RebuildDto {
  @IsOptional() @IsIn(allSourceKinds)
  kind?: string;
}

async function adminOf(prisma: PrismaService, caller: Caller): Promise<HelenAdmin> {
  const userId = caller.kind === 'session' ? caller.userId : '';
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  return { id: userId, name: user?.name ?? 'an admin', roles: caller.kind === 'session' ? caller.adminRoles : [] };
}

/**
 * Admin Support > Helen: each admin's own conversations with BitoCard's internal assistant, and her index (what she
 * reads, how far it has got, and running it now). Every admin may ask her; she reads only what their roles allow.
 */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'finance', 'support')
@Controller('admin/helen')
export class AdminHelenController {
  constructor(
    private readonly helen: HelenService,
    private readonly index: HelenIndexService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  settings() {
    return this.helen.settings();
  }

  @Get('threads')
  async threads(@CurrentCaller() caller: Caller) {
    return this.helen.threads(await adminOf(this.prisma, caller));
  }

  @Get('threads/:id')
  async thread(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.helen.thread(await adminOf(this.prisma, caller), id);
  }

  @Delete('threads/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteThread(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    await this.helen.deleteThread(await adminOf(this.prisma, caller), id);
  }

  /** Asks Helen, in a new conversation or `thread_id`'s; answers with the whole conversation. */
  @Post('messages')
  @HttpCode(HttpStatus.OK)
  async ask(@CurrentCaller() caller: Caller, @Body() body: AskDto) {
    return this.helen.ask(await adminOf(this.prisma, caller), body);
  }

  /** What Helen's search finds for these words (the pieces, as she would read them): for checking the index. */
  @Get('search')
  async search(@CurrentCaller() caller: Caller, @Query() query: SearchDto) {
    const admin = await adminOf(this.prisma, caller);
    return { object: 'list' as const, data: await this.index.search(query.q, admin.roles, { limit: 10 }) };
  }

  @Get('index')
  status() {
    return this.index.status();
  }

  /** Brings the index up to date now (operations), as the `helen` job does every 10 minutes. */
  @Post('index/run')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  async run() {
    return { object: 'helen_index_run' as const, report: await this.index.run(), index: await this.index.status() };
  }

  /** Starts a source (or all of them) again from the beginning; the job rebuilds it. */
  @Post('index/rebuild')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  async rebuild(@Body() body: RebuildDto) {
    await this.index.rebuild(body.kind);
    return this.index.status();
  }
}
