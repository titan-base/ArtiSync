This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Docker Compose

1. 初回は `.env.example` を `.env` にコピーし、PostgreSQL の接続情報を設定します。Compose 内の `DATABASE_URL` はホスト名を `db`、ポートを `5432` にします。
2. 次のコマンドで乱数を生成し、出力を `.env` の `BETTER_AUTH_SECRET` に設定します。環境ごとに別の値を使い、ビルド時と実行時には同じ値を渡します。設定済みの値は引き継ぎ、リポジトリにコミットしないでください。

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

3. 同じコマンドで別の値を作り、`.env` の `INVITE_TOKEN_KEY` に設定します。招待リンクを作るときと、もう一度コピーするときに使います。値を変えると、それまでのリンクは再コピーできなくなりますが、配ったリンクは使えます。

4. 新規DBまたはマイグレーション管理済みのDBなら `docker compose up --build` で起動します。PostgreSQL の起動後、未適用のマイグレーションを実行し、開発サーバーがポート3000で起動します。

### ワークスペースへの移行（マイグレーション 0006）

文書の置き場所が、Vault からワークスペースとプロジェクトに変わりました。それまでの文書は引き継がないため、文書の入ったDBではマイグレーション `0006_workspaces` が失敗します。開発DBは作り直してください。次のコマンドは、ユーザー、ログイン情報、文書を含むDBのデータをすべて消します。

```sh
docker compose down -v
docker compose up --build
```

### 過去に db:push で構築した開発DBの移行

`db:push` はマイグレーション履歴を作りません。既存テーブルがあり `drizzle.__drizzle_migrations` に対応する履歴がない場合、起動時の `db:migrate` が失敗します。元のDBを保持し、別の空DBに移します。次の例は標準の Compose 設定と、現行スキーマに列の互換性がある旧DBを想定しています。

1. 書き込みを停止し、旧DBをバックアップします。バックアップには認証情報や文書が含まれるため、リポジトリ外で保管します。

   ```sh
   docker compose stop app
   docker compose up -d --wait db
   docker compose exec db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc -f /tmp/artisync-old.dump "$POSTGRES_DB"'
   docker compose cp db:/tmp/artisync-old.dump ../artisync-old.dump
   docker compose exec db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc --data-only --schema=public -f /tmp/artisync-data.dump "$POSTGRES_DB"'
   ```

   `document_folders` がある場合、親フォルダへの自己参照について `pg_dump` が警告することがあります。復元時も外部キー検査を有効にしたまま、結果を確認してください。作業中にDBコンテナを再作成すると `/tmp` のファイルが消えるため、その場合は旧DBから再度取得します。

2. 未使用のDB名を選びます。次の例では `artisync_migrated` を使います。作成に失敗したら以降の操作を止めてください。

   ```sh
   docker compose exec db sh -c 'createdb -U "$POSTGRES_USER" artisync_migrated'
   ```

3. `.env` の `DATABASE_URL` の末尾のDB名だけを `artisync_migrated` に変更し、空DBにスキーマを作成します。旧DBの `POSTGRES_DB` はそのままにします。

   ```sh
   docker compose run --rm --build app npm run db:migrate
   docker compose exec db sh -c 'pg_restore -U "$POSTGRES_USER" -d artisync_migrated --data-only --schema=public --single-transaction /tmp/artisync-data.dump'
   ```

4. 復元エラーが出た場合は起動を止め、列や外部キーの差異を確認します。旧DBに戻すには `DATABASE_URL` を元に戻します。移行後は旧DBと新DBでユーザー数や文書数を照合し、`docker compose up --build` でログインと文書の読み書きを確認してください。以降は `db:migrate` で管理します。

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
