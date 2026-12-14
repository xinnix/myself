import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ArticleCommentListQuerySchema, CreateArticleCommentSchema } from '@myself/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { OptionalUserJwtAuthGuard } from '../../assistant/guards/optional-user-jwt.guard';
import { ArticleService } from '../services/article.service';
import { ArticleCommentsService } from '../services/article-comments.service';
import { ArticleSummaryService } from '../services/article-summary.service';

/** zod 校验失败 → 400（同 assistant/points 范式；入参拒绝未声明字段） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : (issue?.message ?? '参数错误'),
    );
  }
  return result.data;
}

/**
 * 小程序公开只读端点（无 guard：资讯对未登录用户可见）。
 * 互动端点（2026-12-10 反哺自 meiliclub M5-N2）：
 * GET /:id/comments 公开只读；POST 评论/点赞挂会话（JwtAuthGuard，service 校验 type==='user'，
 * 未登录 401），违禁词命中 422、先发后审；POST /:id/summary 懒生成 AI 总结（可选登录 +
 * 10/min 限流，LLM 成本护栏，失败 503 不缓存）。静态段 comments 必须声明在 :id 语义之前。
 */
@Controller('articles')
export class ArticleController {
  constructor(
    private readonly articleService: ArticleService,
    private readonly commentsService: ArticleCommentsService,
    private readonly summaryService: ArticleSummaryService,
  ) {}

  @Get()
  async list(@Query('limit') limit?: string) {
    const parsed = Number(limit);
    const take = Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 50) : 20;
    const articles = await this.articleService.listPublished(take);
    return { data: articles };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const article = await this.articleService.getPublishedById(id);
    if (!article) throw new NotFoundException('Article not found');
    return { data: article };
  }

  /** 公开评论列表（先发后审：VISIBLE 即显，HIDDEN 不泄） */
  @Get(':id/comments')
  async comments(@Param('id') id: string, @Query() query: unknown) {
    return this.commentsService.listComments(
      id,
      parseOrBadRequest(ArticleCommentListQuerySchema, query),
    );
  }

  /** 顾客留言（需登录；违禁词命中 422 不落库） */
  @Post(':id/comments')
  @UseGuards(JwtAuthGuard)
  async addComment(
    @CurrentUser() user: { id: string; type: string },
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { content } = parseOrBadRequest(CreateArticleCommentSchema, body);
    return this.commentsService.addComment(user, id, content);
  }

  /** 顾客点赞开关（需登录；已赞再调 = 取消） */
  @Post('comments/:id/like')
  @UseGuards(JwtAuthGuard)
  async toggleLike(@CurrentUser() user: { id: string; type: string }, @Param('id') id: string) {
    return this.commentsService.toggleCommentLike(user, id);
  }

  /** AI 总结懒生成（可选登录 + 10/min 限流：LLM 成本护栏；失败 503 不缓存） */
  @Post(':id/summary')
  @UseGuards(OptionalUserJwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async summary(@Param('id') id: string) {
    return this.summaryService.getOrGenerate(id);
  }
}
