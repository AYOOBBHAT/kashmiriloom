import { listCatalogueClientIndex } from "@/lib/catalogue/client-index";
import { listNavCategories } from "@/lib/categories/public";
import { withCatalogue } from "@/lib/products/repository";
import { CatalogueBridge } from "@/components/catalogue-bridge";
import { SiteHeader } from "@/components/site-header";

export async function HeaderCatalogue() {
  const [result, categories] = await Promise.all([
    withCatalogue(() => listCatalogueClientIndex()),
    withCatalogue(() => listNavCategories()),
  ]);
  const navCategories = categories.ok ? categories.data : [];
  if (!result.ok) {
    return (
      <>
        <CatalogueBridge status="unavailable" products={[]} categories={navCategories} message={result.problem.message} />
        <SiteHeader />
      </>
    );
  }

  return (
    <>
      <CatalogueBridge
        status="ready"
        products={result.data}
        categories={navCategories}
        message={null}
      />
      <SiteHeader />
    </>
  );
}
